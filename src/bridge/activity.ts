/**
 * Bridge — map an OBSERVABLE activity to the core's lawful channels.
 *
 * In the two-process model, awake S rises toward its upper asymptote at rate
 * 1/tauWake for the whole wake episode; local use-dependence (Tononi & Cirelli
 * 2003; Vyazovskiy 2011) is a mechanism of that rise, not a second input.
 * The input is therefore what the agent is doing — observable behaviour — and
 * this module translates it into three channels the core already owns:
 *   - `sleep` selects the asleep Process-S mode (tauSleep recovery).
 *   - an awake activity MODULATES tauWake on a config copy: heavier use shortens
 *     it (faster rise), passive rest lengthens it. S only ever approaches the
 *     ceiling — it never falls while awake.
 *   - the same activity gates the quiet-rest mood-drift slope: Jangraw's 7.3-min
 *     REST finding applies to rest, not to an actively conversing agent. Full
 *     slope only for `rest`; interactive kinds scale it down on a config copy.
 *     The core stays host-agnostic — it only receives a smaller driftPerHour.
 *   - light / exercise / meal / social are genuine entraining cues; they become
 *     zeitgeber inputs at cue onset, feeding the existing PRC + masking gate.
 *
 * Structural direction follows the cited sources; every coefficient below is
 * an ENGINEERING calibration (🟡 ordering, 🔴 magnitude), not a human constant.
 */
import type { ZeitgeberType } from './types.js';

/** Behaviourally observable activity kinds — no invented physiological scale. */
export const ACTIVITY_KINDS = Object.freeze([
  'sleep', 'rest', 'work', 'exercise', 'meal', 'social', 'light', 'screen',
] as const);

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** How one activity kind maps into lawful core channels at full intensity. */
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
}

/**
 * Peak tauWake deviation at intensity 1. 🔴 engineering: bounds the modulation
 * so a busy slot cannot compress the homeostatic time constant arbitrarily.
 */
export const ACTIVITY_TAU_BOUND = 0.6;
/**
 * Drift slope when no activity is scheduled at all. A conversational agent is
 * engaged, not in quiet rest, so the default is well below the lab slope. 🔴 engineering.
 */
export const DEFAULT_STIMULATION_FACTOR = 0.25;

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
  };
}

/**
 * Whether a schedule slot has just begun at local hour `h`. An entraining cue
 * acts at its ONSET, not on every turn it is merely active — repeated PRC
 * application would otherwise drive phase to its cap in a handful of turns.
 * `start` is HH:mm; `h` is a fractional local hour. 🔴 45-minute onset window.
 */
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
