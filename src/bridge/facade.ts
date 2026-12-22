/**
 * One transition = collect inputs → adapt → ONE core.step() → freeze BridgeOutput.
 * A conversation turn may include several transitions.
 * Host never calls step() or re-derives emotion; no second mathematics.
 * Rate changes (PRC phase, tauWake, drift gating) apply to a per-step CONFIG
 * COPY. Process S has one driver: the core's own relaxation.
 */
import {
  clamp, num, step, sleepModeFor, sanitizeDynamicsEntry, sanitizeAffect,
  EMOTION_IDS, AFFECT_POSITIONS,
  type CoreState, type CoreConfig, type CoreOutput, type CoreEvent, type RateInterval,
} from '../core/index.js';
import { adapt, type AdaptContext } from './adapter.js';
import type { Evaluation } from './appraisal.js';
import { DEFAULT_DRIFT_SLOPE_FACTOR, type ActivityPlan } from './activity.js';
import { CUE_INTERVAL_MS } from './state-map.js';
import type { OutputRateSet } from '../types.js';
import type { BridgeRuntimeState, BridgeOutput, PsycheInput } from './types.js';

export interface AdvanceInput {
  /** Persisted core state at the start of this turn. */
  core: CoreState;
  /** Bridge runtime at the start of the transition. */
  runtime: BridgeRuntimeState;
  /** Resolved core config for this agent (already Big Five expanded). */
  config: CoreConfig;
  /** This turn's external inputs, already translated into PsycheInput[] by the host. */
  inputs: PsycheInput[];
  now: number;
  /** Local clock hour (0..24) computed by the host from its timezone. */
  localHour: number;
  /**
   * Lawful mapping of the active schedule slot. Supplies the sleep-wake mode and
   * an optional entraining cue; awake load modulates tauWake on a config COPY.
   * No second homeostatic dose is ever injected — that would double-drive S.
   */
  plan?: ActivityPlan | null;
  /** Optional elapsed schedule. The current plan still controls onset and masking. */
  intervals?: RateInterval[];
  /** True only at a cue's onset, so the PRC fires once rather than every turn. */
  cueOnset?: boolean;
  /** Stable slot identity for the once-per-day cue ledger (e.g. schedule item id). */
  cueKey?: string | null;
  /** Host-side output metering rates; converted to abstract doses by the adapter. */
  outputRates?: Readonly<OutputRateSet>;
  /** The host passes its global switch. Standalone simulations model load by default. */
  loadEnabled?: boolean;
}

export interface AdvanceResult {
  /** Pre-gate appraisal candidates, for reproducible attribution. */
  evaluations: Evaluation[];
  /** Actual post-gate events passed to step, including the local clock. */
  events: CoreEvent[];
  /** New core state to persist. */
  core: CoreState;
  /** New bridge runtime to persist after the transition. */
  runtime: BridgeRuntimeState;
  /** Frozen snapshot shared by every renderer this turn. */
  output: BridgeOutput;
}

/**
 * Allostatic-load config modulation, 🔴 engineering. A load in [0,1] raises
 * negative-emotion baselines by ≤20% and shared impulse gain by ≤15%.
 * Positive baselines, sleep and geometry are unchanged. Applied to a config copy —
 * `step()` still sees a standard CoreConfig and its math stays pure.
 */
export const LOAD_BASELINE_GAIN = 0.20;
export const LOAD_IMPULSE_GAIN_BOOST = 0.15;
/** @deprecated Use LOAD_IMPULSE_GAIN_BOOST. */
export const LOAD_GAIN_GAIN = LOAD_IMPULSE_GAIN_BOOST;

/** Apply load to a config copy. Only called when load > 0. */
function withLoad(config: CoreConfig, load: number): CoreConfig {
  const factor = clamp(load, 0, 1);
  const dynamics = { ...config.dynamics };
  for (const id of EMOTION_IDS) {
    const neg = Math.max(0, -AFFECT_POSITIONS[id].valence);
    if (neg <= 0) continue;
    const before = dynamics[id];
    dynamics[id] = sanitizeDynamicsEntry({
      ...before,
      baseline: before.baseline * (1 + LOAD_BASELINE_GAIN * neg * factor),
    });
  }
  return {
    ...config,
    dynamics,
    affect: sanitizeAffect({
      ...config.affect,
      gain: config.affect.gain * (1 + LOAD_IMPULSE_GAIN_BOOST * factor),
    }),
  };
}

/** Wrap an hour into [0,24). */
function wrapHour(h: number): number {
  const n = Number.isFinite(h) ? h : 0;
  return ((n % 24) + 24) % 24;
}

/**
 * The ONLY transition a host may invoke. Pure: no store, no config source, no clock.
 * Exactly one step() runs, with the phase-shifted config and all adapted events merged.
 */
export function advance(input: AdvanceInput, legacy40 = false): AdvanceResult {
  const { now } = input;
  if (!Number.isFinite(now) || !Number.isFinite(input.localHour)) {
    throw new TypeError('A transition requires finite now and localHour clocks');
  }
  const plan = input.plan ?? null;

  // Schedule contributes lawful inputs, never a second S dose.
  const trackLoad = input.loadEnabled !== false;
  const inputs: PsycheInput[] = trackLoad
    ? [...(input.inputs ?? [])]
    : (input.inputs ?? []).filter((item) => item?.kind !== 'stressDose');
  if (plan?.sleepMode === 'asleep') inputs.push({ kind: 'sleepState', at: now, mode: 'asleep' });

  // One entraining cue per slot per day; the onset window can span several turns.
  let cueFired = false;
  const cueKey = typeof input.cueKey === 'string' && input.cueKey !== '' ? input.cueKey : null;
  const lastCue = cueKey ? Number(input.runtime?.cueAt?.[cueKey]) : NaN;
  const intensity = clamp(plan?.cueIntensity ?? 1, 0, 1);
  const cueDue = cueKey && intensity > 0 && input.cueOnset === true
    && (!Number.isFinite(lastCue) || now - lastCue >= CUE_INTERVAL_MS);
  if (plan?.zeitgeber && cueDue) {
    inputs.push({ kind: 'zeitgeber', at: now, type: plan.zeitgeber, intensity });
    cueFired = true;
  }

  const ctx: AdaptContext = {
    now, localHour: input.localHour, outputRates: input.outputRates,
    personality: legacy40 ? undefined : input.config.personality, legacy40,
  };
  const adapted = adapt(inputs, input.runtime, ctx);
  if (cueFired && cueKey) adapted.runtime.cueAt[cueKey] = now;

  // Config copy: PRC shifts the alerting peak; activity modulates tauWake and
  // quiet-rest drift. Sleep plans carry neutral factors, so no special case.
  const segmented = !!input.intervals?.length;
  const tauFactor = segmented ? 1 : plan?.tauWakeFactor ?? 1;
  const driftSlopeFactor = segmented ? 1 : plan?.stimulationFactor ?? DEFAULT_DRIFT_SLOPE_FACTOR;
  // Stored load still decays during opt-out, but cannot change core dynamics.
  const load = trackLoad ? num(adapted.runtime.load, 0, 0, 1) : 0;
  const needCopy = adapted.runtime.phaseOffset !== 0 || tauFactor !== 1 || driftSlopeFactor !== 1 || load > 0;
  let cfg: CoreConfig = !needCopy ? input.config : {
    ...input.config,
    affect: {
      ...input.config.affect,
      driftPerHour: input.config.affect.driftPerHour * driftSlopeFactor,
    },
    sleep: {
      ...input.config.sleep,
      alertPeakHour: adapted.runtime.phaseOffset === 0
        ? input.config.sleep.alertPeakHour
        : wrapHour(input.config.sleep.alertPeakHour + adapted.runtime.phaseOffset),
      tauWake: input.config.sleep.tauWake * tauFactor,
    },
  };
  // Load is applied last so it composes with phase/activity modulation on the
  // same copy; no second step and no mutation of the input config.
  if (load > 0) cfg = withLoad(cfg, load);

  const events: CoreEvent[] = [...adapted.events, { kind: 'localHour' as const, hour: input.localHour }];
  for (const interval of input.intervals ?? []) events.push({ kind: 'rateInterval', interval });
  // A same-step sleepRelief would double-count recovery already owned by tauSleep.
  // Suppress negative homeostatic pulses while asleep; positive pressure applies.
  // The last explicit mode wins, exactly as in core.step().
  const asleep = sleepModeFor(events) === 'asleep';
  const effective = asleep ? events.filter((e) => e.kind !== 'sleepRelief') : events;
  const coreOut: CoreOutput = step(input.core, now, cfg, effective);

  // Masking is display-only: correct the read-out, never the homeostatic S.
  const displaySleepiness = clamp(
    coreOut.sleepiness + adapted.masking,
    input.config.sleep.floor,
    input.config.sleep.ceiling,
  );

  const output: BridgeOutput = Object.freeze({
    core: coreOut,
    displaySleepiness,
    regulation: adapted.regulation,
    // Expression-layer only: never a core state, never re-stepped downstream.
    relation: adapted.relation,
  });

  return { core: coreOut.state, runtime: adapted.runtime, output, events: effective, evaluations: adapted.evaluations };
}
