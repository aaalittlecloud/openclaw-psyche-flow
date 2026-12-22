/**
 * Closed host→core input contract; the adapter maps each form to CoreEvent[].
 * Inputs are structured tool reports, schedule/cron events and host signals.
 *
 * Anchors (structure, not coefficients): discrete Plutchik self-report (Stone &
 * Shiffman 1994); zeitgebers shift phase via a PRC (Khalsa 2003) while masking
 * is display-only (Aschoff 1960); sleep-wake selects Process-S mode, not phase;
 * reappraisal is antecedent-focused (Gross 2003 / Ochsner 2002), suppression
 * expression-only; relations are partner-specific (Fiske 1992; Brennan 1998;
 * Altman & Taylor 1973) and stay outside the core. Human findings are design
 * priors, not claims about an AI.
 */
import type { EmotionId, CoreOutput } from '../core/index.js';
import type { Appraisal, AppraisalRegulation } from './appraisal.js';
import type { RelationalModel, RelationalEventType, RelationalState, RelationalExpression } from './relation.js';

export type { RelationalModel, RelationalEventType, RelationalState, RelationalExpression };

/** `host` = structural outcome signal translated by the opt-in host adapter. */
export type InputSource = 'self' | 'cron' | 'host';

/**
 * Direct discrete Plutchik deltas (the host's native tool/event form).
 * Bypasses the Russell projection: each key maps straight to a core affectSet
 * entry before repeat discounting and buffering. Direct reports are capped.
 */
export interface AffectDeltaInput {
  kind: 'affectDelta';
  at: number;
  deltas: Partial<Record<EmotionId, number>>;
  source: InputSource;
}

/** Signed change to homeostatic sleep pressure (e.g. a fired event's sleepinessDelta). */
export interface DoseInput {
  kind: 'dose';
  at: number;
  /** Signed homeostatic dose: positive adds pressure, negative relieves it toward the floor. */
  sleep?: number;
}

/**
 * A self-reported stressor that deposits into the slow allostatic-load buffer.
 * It carries NO affect delta: load shifts negative baselines/reactivity over
 * days through the facade's config copy, never an immediate emotion pulse.
 * `level` is reported explicitly by the model; the input carries no text field.
 */
export interface StressDoseInput {
  kind: 'stressDose';
  at: number;
  /** Perceived stress magnitude in [0,1], reported by the model or a host signal. */
  level: number;
  source: InputSource;
}

/**
 * Entraining cues only. Sleep/wake are deliberately NOT here: they are an output
 * of the circadian system (a behavioural state), not a stimulus that entrains it.
 */
export type ZeitgeberType = 'light' | 'exercise' | 'meal' | 'social';

/** A circadian entraining cue. Phase effect and alerting (masking) effect are distinct. */
export interface ZeitgeberInput {
  kind: 'zeitgeber';
  at: number;
  type: ZeitgeberType;
  /** Cue strength, 0..1. */
  intensity: number;
}

/**
 * Sleep-wake behavioural state — selects the Process-S mode (recovery via τs
 * while asleep, pressure accumulation via τw while awake). Distinct from a
 * zeitgeber because it does not phase-shift or mask the clock.
 */
export interface SleepStateInput {
  kind: 'sleepState';
  at: number;
  mode: 'asleep' | 'awake';
}

/** One completed turn's output counts — the sole state-closing feedback channel. */
export interface OutputInput {
  kind: 'output';
  /** Idempotency key handled by the host store; carried here for traceability. */
  runId: string;
  text: number;
  voice: number;
  sticker: number;
  media: number;
}

export type RegulationStrategy = AppraisalRegulation['strategy'] | 'suppression';

/**
 * Emotion regulation (Gross 1998/2002). `reappraisal` is antecedent-focused:
 * strength 0..1 gates this turn's affect impulses when reported together;
 * reported alone it relaxes the already-formed unpleasant response.
 * `suppression` is response-focused: expression only, never a core event.
 * Both also set the rendering style.
 */
export interface RegulationInput {
  kind: 'regulation';
  strategy: 'reappraisal' | 'suppression';
  /** Attenuation strength for reappraisal (0..1); ignored for suppression. */
  strength?: number;
}

/**
 * Declare or update a partner. The ECR-style orientation is per-partner:
 * Bartholomew & Horowitz (1991) assess peer and family representations
 * independently, so a single global "attachment type" would be a category error.
 * Supplied fields replace; omitted fields are preserved.
 */
export interface RelationDefineInput {
  kind: 'relationDefine';
  partnerId: string;
  label?: string;
  /** Fiske (1992) model. If omitted, inferred from `label` or defaults to equality. */
  model?: RelationalModel;
  /** ECR anxiety normalized to 0..1. Omitted = unchanged. */
  anxiety?: number;
  /** ECR avoidance normalized to 0..1. Omitted = unchanged. */
  avoidance?: number;
}

/** One explicit relational event; the model reports it, never infers it from text. */
export interface RelationEventInput {
  kind: 'relationEvent';
  partnerId: string;
  type: RelationalEventType;
  /** Replaces the event's default emotional reading, never added twice. */
  appraisal?: Appraisal;
  regulation?: AppraisalRegulation;
  /** 0..1, default 1. Strength of this relational cue. */
  intensity?: number;
}

/** Make an already-defined partner the current conversation partner. */
export interface RelationSelectInput {
  kind: 'relationSelect';
  partnerId: string;
}

/** Forget one partner entirely (including its relational history). */
export interface RelationRemoveInput {
  kind: 'relationRemove';
  partnerId: string;
}

export type PsycheInput =
  | { kind: 'appraisal'; appraisal: Appraisal; regulation?: AppraisalRegulation }
  | AffectDeltaInput
  | ZeitgeberInput
  | SleepStateInput
  | DoseInput
  | StressDoseInput
  | OutputInput
  | RegulationInput
  | RelationDefineInput
  | RelationEventInput
  | RelationSelectInput
  | RelationRemoveInput;

/** Per-source, per-emotion history for the repeat discount. */
export interface RepeatReportRecord {
  at: number;
  count: number;
  /** Absent in older v4 records. Reversals start a new sequence. */
  direction?: -1 | 1;
}

/** @deprecated The repeat discount is an input policy. Use RepeatReportRecord. */
export type HabituationRecord = RepeatReportRecord;

/** Max accumulated PRC phase drift (hours), 🔴 engineering; shared by runtime and sanitizer. */
export const MAX_PHASE_OFFSET_HOURS = 4;

/** Host runtime persisted beside CoreState (phase, repeats, relations, support). */
export interface BridgeRuntimeState {
  /** Persistence schema, independent of the npm package version. */
  version: 4;
  /**
   * Cumulative allostatic stress load in [0,1]; decays slowly across days and
   * shifts negative baselines/gain through the facade's config copy. Never an
   * emotion pulse and never injected as text. 🔴 engineering magnitude.
   */
  load: number;
  /** Anchor for load decay (ms), advanced every turn. */
  loadAt: number;
  /** Accumulated PRC phase shift in hours; added to the alerting peak each step. */
  phaseOffset: number;
  /** Timestamp of the last phase decay anchor (ms); advances every turn. */
  phaseAt: number;
  /** Decaying support availability, 0..1; buffers stress × support (Cohen & Wills 1985), never a mood lift. */
  supportBuffer: number;
  /** Timestamp of the last support decay anchor — advances every turn (ms). */
  supportAt: number;
  /** Legacy v4 storage key for repeat history by source and emotion. */
  habituation: Record<string, RepeatReportRecord>;
  /** Partner-specific relational states, keyed by a sanitized partnerId. */
  relations: Record<string, RelationalState>;
  /** The partner this turn addresses, or null when none was declared. */
  activePartnerId: string | null;
  /** Last-fire timestamp per entraining slot (slot key → ms). */
  cueAt: Record<string, number>;
}

/** Frozen per-turn snapshot handed to every renderer. Never re-stepped downstream. */
export interface BridgeOutput {
  /** The core's observable output for this one step. */
  core: CoreOutput;
  /** Core sleepiness plus the display-only masking correction, clamped to scale. */
  displaySleepiness: number;
  /** Regulation strategy in force this turn, if any. */
  regulation: RegulationStrategy | null;
  /** Expression-layer relational read-out; never a core state. */
  relation: RelationalExpression | null;
}
