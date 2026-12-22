/**
 * One turn = collect inputs → adapt → ONE core.step() → freeze BridgeOutput.
 * Host never calls step() or re-derives emotion; no second mathematics.
 * Rate changes (PRC phase, tauWake, drift gating) apply to a per-step CONFIG
 * COPY. Process S has one driver: the core's own relaxation.
 */
import {
  clamp, num, step, sanitizeDynamicsEntry, sanitizeAffect,
  EMOTION_IDS, AFFECT_POSITIONS,
  type CoreState, type CoreConfig, type CoreOutput, type CoreEvent,
} from '../core/index.js';
import { adapt, type AdaptContext } from './adapter.js';
import type { Evaluation } from './appraisal.js';
import { DEFAULT_STIMULATION_FACTOR, type ActivityPlan } from './activity.js';
import type { OutputRateSet } from '../types.js';
import type { BridgeRuntimeState, BridgeOutput, PsycheInput } from './types.js';

export interface AdvanceInput {
  /** Persisted core state at the start of this turn. */
  core: CoreState;
  /** Persisted bridge runtime (phase, de-dup records, relations) at turn start. */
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
  /** New bridge runtime to persist (phase, de-dup records, relations updated). */
  runtime: BridgeRuntimeState;
  /** Frozen snapshot shared by every renderer this turn. */
  output: BridgeOutput;
}

const DAY_MS = 86_400_000;

/**
 * Allostatic-load config modulation, 🔴 engineering. A load in [0,1] raises
 * negative-emotion baselines by ≤20% and affect gain by ≤15%; positive emotions,
 * sleep and geometry are untouched. Applied to a per-step CONFIG COPY only —
 * `step()` still sees a standard CoreConfig and its math stays pure.
 */
export const LOAD_BASELINE_GAIN = 0.20;
export const LOAD_GAIN_GAIN = 0.15;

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
      gain: config.affect.gain * (1 + LOAD_GAIN_GAIN * factor),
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
export function advance(input: AdvanceInput): AdvanceResult {
  const now = Number.isFinite(input.now) ? input.now : Date.now();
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
  const cueDue = cueKey && input.cueOnset === true
    && (!Number.isFinite(lastCue) || now - lastCue >= DAY_MS);
  if (plan?.zeitgeber && cueDue) {
    inputs.push({ kind: 'zeitgeber', at: now, type: plan.zeitgeber, intensity: 1 });
    cueFired = true;
  }

  const ctx: AdaptContext = { now, localHour: input.localHour, outputRates: input.outputRates };
  const adapted = adapt(inputs, input.runtime, ctx);
  if (cueFired && cueKey) adapted.runtime.cueAt[cueKey] = now;

  // Config copy: PRC shifts the alerting peak; activity modulates tauWake and
  // quiet-rest drift. Sleep plans carry neutral factors, so no special case.
  const tauFactor = plan ? plan.tauWakeFactor : 1;
  const stimFactor = plan ? plan.stimulationFactor : DEFAULT_STIMULATION_FACTOR;
  // Stored load still decays during opt-out, but cannot change core dynamics.
  const load = trackLoad ? num(adapted.runtime.load, 0, 0, 1) : 0;
  const needCopy = adapted.runtime.phaseOffset !== 0 || tauFactor !== 1 || stimFactor !== 1 || load > 0;
  let cfg: CoreConfig = !needCopy ? input.config : {
    ...input.config,
    affect: {
      ...input.config.affect,
      driftPerHour: input.config.affect.driftPerHour * stimFactor,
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
  // A same-step sleepRelief would double-count recovery already owned by tauSleep.
  // Suppress negative homeostatic pulses while asleep; positive pressure applies.
  const asleep = events.some((e) => e.kind === 'sleepTarget' && e.mode === 'asleep');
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
