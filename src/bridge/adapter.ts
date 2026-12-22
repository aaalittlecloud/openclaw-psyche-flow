/**
 * Four pure gates from PsycheInput[] to one CoreEvent[] batch.
 * 1 Normalize discrete Plutchik self-reports (Stone & Shiffman 1994).
 * 2 De-duplicate repeat reports — I/O hygiene, NOT habituation.
 * 3 Time dual channel: PRC phase shift (Khalsa 2003) plus display-only masking
 *   (Aschoff 1960); neither writes S. Phase homeostasis bounds daily drift.
 * 4 Relations: partner state outside the core, support as stress × availability
 *   (Cohen & Wills 1985), never a mood lift. See relation.ts for evidence bounds.
 * All coefficients are 🔴 engineering unless marked otherwise.
 */
import {
  clamp, num, relax, EMOTION_IDS,
  type EmotionId, type CoreEvent,
} from '../core/index.js';
import {
  emptyBridgeRuntime, MAX_LOAD,
} from './state-map.js';
import { MAX_PHASE_OFFSET_HOURS } from './types.js';
import {
  gateRelations, applyNegativeBuffer,
  SUPPORT_BUFFER_HALFLIFE_HOURS, SUPPORT_RECOVERY_FRACTION,
  type RelationalOp, type RelationalExpression,
} from './relation.js';
import { outputDosesOf, DEFAULT_OUTPUT_RATES } from '../output-rates.js';
import type { OutputRateSet } from '../types.js';
import { evaluate, type Evaluation } from './appraisal.js';
import type {
  PsycheInput, AffectDeltaInput, ZeitgeberInput,
  SleepStateInput, DoseInput, OutputInput, RegulationInput, ZeitgeberType,
  RegulationStrategy, BridgeRuntimeState, HabituationRecord,
} from './types.js';

/* ---------------------------------------------------------- tunables (all ENGINEERING) */

/** Repeat-report discount 🟡 I/O choice, 🔴 value; not habituation (rumination can intensify). */
export const REPEAT_DISCOUNT_RHO = 0.6;
/** Window within which repeats are discounted (ms). 🔴 engineering. */
export const REPEAT_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Core-body-temperature nadir (local hour) — PRC crossover. 🟢 empirical (~04:00-05:00). */
export const CBT_NADIR_HOUR = 5;
/** Base phase amplitude in hours at full intensity for a light cue. 🔴 engineering. */
export const PRC_AMPLITUDE_HOURS = 0.5;
/** Slow pull toward zero; bounded stability under daily cues, not a fitted human period. 🔴 */
export const PHASE_HOMEOSTASIS_HALFLIFE_HOURS = 72;
/** Immediate alerting (masking) points at full light intensity; lowers displayed sleepiness. 🔴 engineering. */
export const MASKING_MAX_POINTS = 8;
/** Relative entrainment strength by cue type. 🟢 ordering (light >> social), 🔴 ratios. */
export const ZEITGEBER_WEIGHT: Readonly<Record<ZeitgeberType, number>> = Object.freeze({
  light: 1, exercise: 0.6, meal: 0.3, social: 0.2,
});
/** Max emotion labels per tool call — channel bandwidth, NOT working-memory capacity. 🔴 */
export const ATTENTIONAL_FOCUS_CAPACITY = 3;
/**
 * Fraction of a late reappraisal's strength applied to an already-formed
 * unpleasant response. A same-turn antecedent gate is the primary pathway;
 * recovery after the fact is weaker. 🔴 engineering.
 */
export const REAPPRAISAL_RECOVERY_FRACTION = 0.7;

/**
 * Allostatic load: slow decay half-life in hours and saturation scale for a
 * deposited stressor. 🟢 direction (chronic stress accumulates then recovers),
 * 🔴 magnitude and timescale — engineering, not fitted human data.
 */
export const ALLOSTATIC_HALFLIFE_HOURS = 72;
export const STRESS_DOSE_SCALE = 0.25;

/* ---------------------------------------------------------- gates 1-2: normalization and de-duplication */

/** Discount factor for the n-th same-emotion report (n>=1). I/O hygiene, not habituation. */
export function repeatDiscountFactor(count: number): number {
  const n = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
  return Math.pow(REPEAT_DISCOUNT_RHO, n - 1);
}

/* ---------------------------------------------------------- gate 3: time dual channel */

/** Shortest signed hour difference from `h` to `ref`, in (-12, 12]. */
function signedHourDiff(h: number, ref: number): number {
  const d = ((h - ref) % 24 + 24) % 24;
  return d > 12 ? d - 24 : d;
}

/**
 * PRC delta relative to ENDOGENOUS phase: crossover at CBT nadir + phaseOffset
 * (Khalsa 2003), not a fixed wall-clock hour. Before nadir → delay, after →
 * advance. 🟢 sign/order, 🔴 amplitude.
 */
export function phaseDelta(
  type: ZeitgeberType, intensity: unknown, localHour: number, phaseOffset = 0,
): number {
  const weight = ZEITGEBER_WEIGHT[type] ?? 0;
  if (weight <= 0) return 0;
  const strength = clamp(intensity, 0, 1);
  const offset = Number.isFinite(phaseOffset) ? phaseOffset : 0;
  const diff = signedHourDiff(localHour, CBT_NADIR_HOUR + offset);
  if (Math.abs(diff) < 1e-9) return 0;
  const direction = diff < 0 ? 1 : -1; // before nadir -> delay (+), after -> advance (-)
  return direction * PRC_AMPLITUDE_HOURS * weight * strength;
}

/** Immediate alerting (masking) correction on displayed sleepiness; negative = more alert. */
export function maskingOf(type: ZeitgeberType, intensity: unknown): number {
  if (type !== 'light' && type !== 'exercise' && type !== 'meal') return 0;
  const strength = clamp(intensity, 0, 1);
  const weight = ZEITGEBER_WEIGHT[type] ?? 0;
  return -MASKING_MAX_POINTS * weight * strength;
}

/* ---------------------------------------------------------- input guards */

/** Clean discrete deltas: known emotions, finite, in [-1,1], top ATTENTIONAL_FOCUS_CAPACITY by |value|. */
export function cleanDeltas(raw: unknown): Partial<Record<EmotionId, number>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<{ id: EmotionId; value: number }> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(EMOTION_IDS as readonly string[]).includes(key)) continue;
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    const v = clamp(n, -1, 1);
    if (v !== 0) entries.push({ id: key as EmotionId, value: v });
  }
  entries.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const out: Partial<Record<EmotionId, number>> = {};
  for (const e of entries.slice(0, ATTENTIONAL_FOCUS_CAPACITY)) out[e.id] = e.value;
  return out;
}

function asAffectDelta(v: PsycheInput): v is AffectDeltaInput { return v.kind === 'affectDelta'; }
function asZeit(v: PsycheInput): v is ZeitgeberInput { return v.kind === 'zeitgeber'; }
function asSleepState(v: PsycheInput): v is SleepStateInput { return v.kind === 'sleepState'; }
function asDose(v: PsycheInput): v is DoseInput { return v.kind === 'dose'; }
function asOutput(v: PsycheInput): v is OutputInput { return v.kind === 'output'; }
function asReg(v: PsycheInput): v is RegulationInput { return v.kind === 'regulation'; }

/* ---------------------------------------------------------- main adapter */

export interface AdaptContext {
  now: number;
  /** Local clock hour (0..24) at `now`, provided by the host (timezone knowledge stays outside). */
  localHour: number;
  /** Host-side output metering rates; used ONLY to convert counts to abstract doses. */
  outputRates?: Readonly<OutputRateSet>;
}

export interface AdaptResult {
  evaluations: Evaluation[];
  /** The single CoreEvent[] batch to hand to core.step(). */
  events: CoreEvent[];
  /** Bridge runtime AFTER this turn (phase, de-dup records, relational states). */
  runtime: BridgeRuntimeState;
  /** Display-only alerting correction summed over this turn. */
  masking: number;
  /** Regulation strategy in force this turn, if any. */
  regulation: RegulationStrategy | null;
  /** Expression-layer relational read-out for the active partner, if any. */
  relation: RelationalExpression | null;
}

/**
 * Translate one turn's PsycheInput[] into one CoreEvent[] batch plus the host-side
 * side-effects the core does not own. Pure: never mutates inputs or stored runtime.
 */
export function adapt(
  inputs: PsycheInput[],
  runtime: BridgeRuntimeState,
  ctx: AdaptContext,
): AdaptResult {
  const list = Array.isArray(inputs) ? inputs : [];
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
  const hour = clamp(ctx.localHour, 0, 24);
  const base = runtime && typeof runtime === 'object' ? runtime : emptyBridgeRuntime();

  let phaseAcc = clamp(Number(base.phaseOffset), -MAX_PHASE_OFFSET_HOURS, MAX_PHASE_OFFSET_HOURS);
  if (!Number.isFinite(phaseAcc)) phaseAcc = 0;
  // Phase homeostasis: relax toward zero by elapsed time before applying new
  // cues, so a fixed daily cue cannot accumulate to the ±4 h cap. The anchor
  // advances every turn, keeping the decay semigroup-exact.
  const phaseAtPrev = num(base.phaseAt, now, 0, 1e15);
  const phaseDt = Math.max(0, (now - phaseAtPrev) / 3_600_000);
  phaseAcc = relax(phaseAcc, 0, Math.LN2 / PHASE_HOMEOSTASIS_HALFLIFE_HOURS, phaseDt);
  let masking = 0;
  let regulation: RegulationStrategy | null = null;
  const records: Record<string, HabituationRecord> = { ...base.habituation };
  const affectEvents: CoreEvent[] = [];
  const pulseEvents: CoreEvent[] = [];

  // GATE 4: translate relations first so their impulses obey the same dedup rules.
  const relOps: RelationalOp[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.kind === 'relationDefine') {
      relOps.push({
        op: 'define', partnerId: raw.partnerId, label: raw.label, model: raw.model,
        anxiety: raw.anxiety, avoidance: raw.avoidance,
      });
    } else if (raw.kind === 'relationEvent') {
      relOps.push({
        op: 'event', partnerId: raw.partnerId, eventType: raw.type, intensity: raw.intensity,
        appraisal: raw.appraisal,
      });
    } else if (raw.kind === 'relationSelect') {
      relOps.push({ op: 'select', partnerId: raw.partnerId });
    } else if (raw.kind === 'relationRemove') {
      relOps.push({ op: 'remove', partnerId: raw.partnerId });
    }
  }
  const rel = gateRelations(relOps, base.relations ?? {}, base.activePartnerId ?? null, now);
  const evaluations = [...rel.evaluations];

  // Support availability tops up on a cue and decays; it buffers negative
  // pulses now and later, never lifting mood by itself.
  const supportPrev = clamp(num(base.supportBuffer, 0, 0, 1), 0, 1);
  const supportAtPrev = num(base.supportAt, now, 0, 1e15);
  const elapsedH = Math.max(0, (now - supportAtPrev) / 3_600_000);
  const supportDecayed = supportPrev * Math.exp(-Math.LN2 * elapsedH / SUPPORT_BUFFER_HALFLIFE_HOURS);
  const supportGain = clamp(num(rel.supportGain, 0, 0, 1), 0, 1);
  const supportBuffer = clamp(supportDecayed + (1 - supportDecayed) * supportGain, 0, 1);
  // Store the decayed value AND advance the anchor each turn; keeping the old
  // timestamp would re-apply elapsed decay (double decay).
  const supportAt = now;

  // Allostatic load: decay by elapsed time, then fold this turn's stressDose
  // inputs through one saturating map (batch-capped, like host signals). No
  // affect pulse is produced here — load only modulates config in the facade.
  const loadPrev = clamp(num(base.load, 0, 0, MAX_LOAD), 0, MAX_LOAD);
  const loadAtPrev = num(base.loadAt, now, 0, 1e15);
  const loadDtH = Math.max(0, (now - loadAtPrev) / 3_600_000);
  const loadDecayed = loadPrev * Math.exp(-Math.LN2 * loadDtH / ALLOSTATIC_HALFLIFE_HOURS);
  let stressSum = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || raw.kind !== 'stressDose') continue;
    stressSum += clamp(num((raw as { level?: unknown }).level, 0, 0, 1), 0, 1);
  }
  const stressDose = clamp(stressSum, 0, 1) * STRESS_DOSE_SCALE;
  const load = clamp(loadDecayed + stressDose, 0, MAX_LOAD);
  const loadAt = now;

  const negativeKeep = 1 - supportBuffer;
  if (supportGain > 0) {
    // A fresh support cue also eases an already-formed negative response;
    // this is the recovery half of buffering, never a positive-affect pulse.
    pulseEvents.push({
      kind: 'affectRecovery',
      strength: supportGain * SUPPORT_RECOVERY_FRACTION,
    });
  }

  // Keep the original v4 keys for self-reports. Unrelated host, cron and
  // relationship events cannot spend or reset a self-report's discount.
  let hasAffect = false;
  function addAffect(deltas: AffectDeltaInput['deltas'], at: number, source: AffectDeltaInput['source'] | 'relation') {
    const ids = Object.keys(deltas) as EmotionId[];
    if (!ids.length) return;
    hasAffect = true;
    const keyOf = (id: EmotionId) => source === 'self' ? id : `${source}:${id}`;
    const recent = (id: EmotionId) => {
      const prev = records[keyOf(id)];
      return prev && at >= prev.at && at - prev.at <= REPEAT_WINDOW_MS ? prev : undefined;
    };
    // Introducing a new label earns one full mixed report. Merely repeating
    // the same pair must not bypass the gate on every turn.
    const novelMix = ids.length > 1 && ids.some((id) => !recent(id));
    const out: Partial<Record<EmotionId, number>> = {};
    for (const id of ids) {
      const prev = recent(id);
      const value = deltas[id] ?? 0;
      const direction = value < 0 ? -1 : 1;
      const repeat = prev && !novelMix && (prev.direction === undefined || prev.direction === direction);
      const count = repeat ? prev.count + 1 : 1;
      const delta = value * repeatDiscountFactor(count);
      if (delta !== 0) out[id] = delta;
      records[keyOf(id)] = { at, count, direction };
    }
    // Stress × support: inert without a negative pulse.
    const buffered = applyNegativeBuffer(out, negativeKeep);
    if (Object.keys(buffered).length > 0) affectEvents.push({ kind: 'affectSet', deltas: buffered });
  }
  for (const raw of list) {
    if (raw && asAffectDelta(raw)) {
      addAffect(cleanDeltas(raw.deltas), Number.isFinite(raw.at) ? raw.at : now, raw.source);
    } else if (raw?.kind === 'appraisal') {
      const evaluation = evaluate(raw.appraisal);
      evaluations.push(evaluation);
      addAffect(evaluation.deltas, now, 'self');
    }
  }
  addAffect(rel.deltas, now, 'relation');

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    if (asZeit(raw)) {
      // Entrainment only: evaluate the PRC against the CURRENT phase, then advance.
      const type = raw.type;
      const intensity = raw.intensity;
      phaseAcc = clamp(phaseAcc + phaseDelta(type, intensity, hour, phaseAcc), -MAX_PHASE_OFFSET_HOURS, MAX_PHASE_OFFSET_HOURS);
      masking += maskingOf(type, intensity);
    } else if (asSleepState(raw)) {
      // Behavioural sleep state selects Process-S mode, not phase.
      pulseEvents.push({ kind: 'sleepTarget', mode: raw.mode === 'asleep' ? 'asleep' : 'awake' });
    } else if (asDose(raw)) {
      const sleep = Number(raw.sleep);
      if (Number.isFinite(sleep) && sleep > 0) pulseEvents.push({ kind: 'sleepDose', points: sleep });
      if (Number.isFinite(sleep) && sleep < 0) pulseEvents.push({ kind: 'sleepRelief', points: -sleep });
    } else if (asOutput(raw)) {
      // Convert host counts to abstract doses at the boundary.
      const counts = {
        textLength: Math.max(0, Number(raw.text) || 0),
        voiceChars: Math.max(0, Number(raw.voice) || 0),
        stickerCount: Math.max(0, Number(raw.sticker) || 0),
        mediaCount: Math.max(0, Number(raw.media) || 0),
      };
      const doses = outputDosesOf(counts, ctx.outputRates ?? DEFAULT_OUTPUT_RATES);
      pulseEvents.push({ kind: 'outputDose', sleep: doses.sleep, friction: doses.friction });
    } else if (asReg(raw)) {
      if (raw.strategy === 'suppression') {
        // Response-focused: changes expression only, never a core event.
        regulation = 'suppression';
      } else {
        regulation = 'reappraisal';
        const strength = clamp(num(raw.strength, 0.5, 0, 1), 0, 1);
        // With a same-turn impulse: antecedent gate. Alone: later recovery.
        pulseEvents.push(hasAffect
          ? { kind: 'reappraisal', strength }
          : { kind: 'affectRecovery', strength: strength * REAPPRAISAL_RECOVERY_FRACTION });
      }
    }
  }

  // Batch order is irrelevant to the core, which applies MODE events first.
  const events: CoreEvent[] = [...pulseEvents, ...affectEvents];

  return {
    events,
    evaluations,
    runtime: {
      version: 4,
      load, loadAt,
      phaseOffset: phaseAcc,
      phaseAt: now,
      habituation: records,
      relations: rel.relations,
      activePartnerId: rel.activePartnerId,
      cueAt: { ...(base.cueAt ?? {}) },
      supportBuffer,
      supportAt,
    },
    masking: clamp(masking, -MASKING_MAX_POINTS, 0),
    regulation,
    relation: rel.expression,
  };
}
