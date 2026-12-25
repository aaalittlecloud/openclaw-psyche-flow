/**
 * Map observable activity onto channels the core already owns. Use-dependence
 * (Tononi & Cirelli 2003; Vyazovskiy 2011) modulates tauWake, not a second S
 * input; awake S only rises. Activity also gates the quiet-rest drift slope
 * (Jangraw 2023). Light/exercise/meal/social become zeitgebers at onset.
 * 🟡 ordering / 🔴 magnitudes: engineering, not human constants.
 */
import type { ZeitgeberType } from './types.js';

/** Behaviourally observable activity kinds — no invented physiological scale. */
export const ACTIVITY_KINDS = Object.freeze([
  'sleep', 'rest', 'work', 'exercise', 'meal', 'social', 'light', 'screen',
] as const);

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** Effective schedule modifiers for one interval. */
export interface ActivityPlan {
  /** Sleep-wake behavioural state; null = leave the core's default awake law. */
  sleepMode: 'asleep' | null;
  /** Multiplier on tauWake while awake: <1 = faster S rise, >1 = slower. */
  tauWakeFactor: number;
  /**
   * Multiplier on the quiet-rest mood-drift slope. 1 = full lab slope (rest),
   * <1 = an engaged agent, where the quiet-rest finding does not apply. 🔴 engineering.
   */
  stimulationFactor: number;
  /** Entraining cue carried by this activity, if any. */
  zeitgeber: ZeitgeberType | null;
  /** Omitted in earlier trace-2 plans, which always applied full-strength cues. */
  cueIntensity?: number;
}

/** Bound on tauWake modulation so a busy slot cannot compress it arbitrarily. 🔴 */
export const ACTIVITY_TAU_BOUND = 0.6;
/**
 * No slot is evidence of neither quiet rest nor a particular activity. Keep
 * the quiet-rest drift disabled until a schedule slot supplies its own law.
 * Otherwise an unscheduled agent reaches the negative drift floor after a
 * short idle period and appears emotionally frozen for the rest of the day.
 */
export const DEFAULT_DRIFT_SLOPE_FACTOR = 0;

const PLAN: Readonly<Record<ActivityKind, ActivityPlan>> = Object.freeze({
  sleep:    { sleepMode: 'asleep', tauWakeFactor: 1,    stimulationFactor: 0,    zeitgeber: null },
  rest:     { sleepMode: null,     tauWakeFactor: 1.5,  stimulationFactor: 1,    zeitgeber: null },
  work:     { sleepMode: null,     tauWakeFactor: 0.85, stimulationFactor: 0.5,  zeitgeber: null },
  exercise: { sleepMode: null,     tauWakeFactor: 0.7,  stimulationFactor: 0.4,  zeitgeber: 'exercise' },
  meal:     { sleepMode: null,     tauWakeFactor: 1,    stimulationFactor: 0.6,  zeitgeber: 'meal' },
  social:   { sleepMode: null,     tauWakeFactor: 0.95, stimulationFactor: 0.5,  zeitgeber: 'social' },
  light:    { sleepMode: null,     tauWakeFactor: 1,    stimulationFactor: 0.7,  zeitgeber: 'light' },
  screen:   { sleepMode: null,     tauWakeFactor: 0.9,  stimulationFactor: 0.8,  zeitgeber: null },
});

/** True for a declared activity kind; no silent fallback for unknown values. */
export function isActivityKind(v: unknown): v is ActivityKind {
  return typeof v === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(v);
}

/**
 * Resolve a stored kind. When `kind` is absent, a sleep title or a strongly
 * negative rate maps to `sleep`, a strongly positive rate to `work`, otherwise
 * to light `rest`.
 */
export function storedKindFor(title: unknown, storedRate: unknown): ActivityKind {
  const t = typeof title === 'string' ? title.toLowerCase() : '';
  const r = Number(storedRate);
  // Chinese sleep titles are recognized too.
  if (t.includes('sleep') || t.includes('睡') || (Number.isFinite(r) && r <= -0.3)) return 'sleep';
  if (Number.isFinite(r) && r >= 0.3) return 'work';
  return 'rest';
}

/**
 * Resolve one activity into its plan. Unknown kinds degrade to neutral `rest`.
 * Intensity scales only the DEVIATION from neutral, so intensity 0 = baseline
 * tauWake and no phase effect.
 */
export function activityPlan(kind: unknown, intensity: unknown): ActivityPlan {
  const base = isActivityKind(kind) ? PLAN[kind] : PLAN.rest;
  const s = Number(intensity);
  const strength = Number.isFinite(s) ? Math.max(0, Math.min(1, s)) : 1;
  if (base.sleepMode !== null) {
    return { sleepMode: 'asleep', tauWakeFactor: 1, stimulationFactor: 0, zeitgeber: null };
  }
  const deviation = Math.max(-ACTIVITY_TAU_BOUND, Math.min(ACTIVITY_TAU_BOUND, base.tauWakeFactor - 1));
  return {
    sleepMode: null,
    tauWakeFactor: Math.max(0.25, 1 + deviation * strength),
    // Scale only the deviation from full rest: intensity 0 keeps the rest slope,
    // higher intensity makes an engaged slot less "quiet".
    stimulationFactor: 1 - (1 - base.stimulationFactor) * strength,
    zeitgeber: base.zeitgeber,
    ...(base.zeitgeber ? { cueIntensity: strength } : {}),
  };
}

/** Cue fires at slot ONSET only (HH:mm start, fractional hour h); repeated PRC
 * application would drive phase to its cap. 🔴 45-minute window. */
export const CUE_ONSET_WINDOW_HOURS = 0.75;

export function isCueOnset(start: unknown, localHour: unknown): boolean {
  if (typeof start !== 'string') return false;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(start);
  const h = Number(localHour);
  if (!m || !Number.isFinite(h)) return false;
  const startHour = Number(m[1]) + Number(m[2]) / 60;
  const diff = ((h - startHour) % 24 + 24) % 24;
  return diff < CUE_ONSET_WINDOW_HOURS;
}
