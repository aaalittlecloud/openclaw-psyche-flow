/**
 * Core contracts: affect geometry, decay rates, homeostatic pressure, typed events.
 * No host imports; the bridge translates host concepts into this vocabulary.
 */
import type { EmotionId } from './geometry.js';

/** Per-emotion decay parameters. Each phase has its own derived half-life. */
export interface EmotionDynamics {
  /** Baseline intensity in (0,1); the resting level of this emotion. */
  baseline: number;
  /** Base hours. Each phase uses max(0.02, halfLifeHours × its ratio). */
  halfLifeHours: number;
}
export type DynamicsMap = Record<EmotionId, EmotionDynamics>;

/**
 * Normalized Big Five coordinates in [-1,1].
 * E→positive and N→negative baseline/recovery: Watson & Clark 1992; Hemenover 2003.
 * Weaker mappings are marked in config.ts.
 */
export interface BigFive {
  openness: number;
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

/** Global affect parameters. */
export interface AffectConfig {
  /** Off-diagonal scale of the Plutchik wheel coupling matrix, [0,1]. HEURISTIC. */
  coupling: number;
  /** Fraction of an impulse routed to the fast (onset) phase, [0,1]. */
  fastWeight: number;
  /** Fast half-life = halfLifeHours × fastRatio. Verduyn onset stage. */
  fastRatio: number;
  /** Slow half-life = halfLifeHours × slowRatio. Verduyn offset stage. */
  slowRatio: number;
  /** Logit shift for a fully-damped impulse. Engineering gain, not a fitted constant. */
  gain: number;
  /** tanh damping coefficient. Engineering shape parameter. */
  dampK: number;
  /** Jangraw 2023 linear mood slope, normalized scale units per hour (≥0). */
  driftPerHour: number;
  /** Lower bound of quiet-rest drift, [−1,0]; minutes-scale lab slope must not extrapolate for hours. 🔴 */
  driftFloor: number;
  /** Sleep-only recovery half-life toward neutral; direction Walker & van der Helm 2009 / Yoo 2007, 🔴 magnitude. */
  sleepRecoveryHalfLifeHours: number;
  /** Mood-congruent drive Σ g(u)·valence on drift; 🔴 engineering. */
  moodRecovery: number;
  /** Read-out gain of drift on valence, independent of impulse `gain`. */
  driftGain: number;
}

/**
 * Two-process sleep (Borbély / Daan-Beersma-Borbély): Process S exponential
 * accumulator, Process C alerting cosine. The classical H+/H− switching layer
 * is supplied by host schedule events, not claimed here.
 */
export interface SleepConfig {
  /** Homeostatic ceiling S∞ (awake asymptote), default 100 (classical model uses 1). */
  ceiling: number;
  /** Homeostatic floor S0 (asleep asymptote), default 0. */
  floor: number;
  /** Awake time constant τw in hours: dS/dt = (S∞−S)/τw. Daan 1984: χw = 18.2 h. */
  tauWake: number;
  /** Sleep time constant τs in hours: dS/dt = −(S−S0)/τs. Daan 1984: χs = 4.2 h. */
  tauSleep: number;
  /** Circadian alerting amplitude in pressure points (Process C). */
  circadianAmplitude: number;
  /** Local clock hour at which circadian ALERTING peaks; sleepiness peaks 12h later. */
  alertPeakHour: number;
}

/** Independent friction scalar for output-cost pressure; 🔴 engineering, not an affect-theory construct. */
export interface FrictionConfig {
  /** Half-life in hours of friction decay. */
  halfLifeHours: number;
  /** Saturation scale in points; larger = slower approach to 100. */
  saturationScale: number;
}

/**
 * Optional group-level age prior on top of Big Five; null = no effect.
 * Direction is literature-anchored, magnitude deliberately tiny 🔴. Sleep
 * constants and affect geometry are untouched.
 */
export interface IndividualTraits {
  /** Whole years 1..120; null = unknown. Anchor 25; capped influence. */
  age: number | null;
}

/** Named whole-vector Big-Five presets are conveniences, not personality types. */
export type ProfileId = 'moderate' | 'balanced' | 'resilient' | 'reactive' | 'steady' | 'sensitive';

/** A complete core configuration. Every field is a number or a plain record. */
export interface CoreConfig {
  /** The resolved Big Five vector actually in force (never a preset label). */
  personality: BigFive;
  dynamics: DynamicsMap;
  affect: AffectConfig;
  sleep: SleepConfig;
  friction: FrictionConfig;
}

/**
 * Persisted state: per emotion the total logit `l` and slow deviation `s`;
 * fast deviation = l − β − s. (l, s) is the exact-relaxation primitive.
 */
export interface CoreState {
  /** Total logit per emotion in canonical order. */
  logits: Record<EmotionId, number>;
  /** Slow-phase logit deviation per emotion. */
  slow: Record<EmotionId, number>;
  /** Homeostatic sleep pressure (sleepiness ceiling/floor). */
  S: number;
  /** Independent friction scalar (0..100). */
  friction: number;
  /** Core-affect drift under quiet rest, in [−1,0]. Read-out projection only. */
  drift: number;
  /** Emotion clock (ms). */
  affectAt: number;
  /** Homeostatic clock (ms). */
  sleepAt: number;
  /** Friction clock (ms). */
  frictionAt: number;
  /** Drift clock (ms). */
  driftAt: number;
}

/** Absolute end in ms. The core only sees rates, never a calendar or slot text. */
export interface RateInterval {
  until: number;
  asleep: boolean;
  tauWakeFactor: number;
  driftFactor: number;
}

/** The ONLY input channel to the core. All host concepts map to one of these. */
export type CoreEvent =
  | { kind: 'rateInterval'; interval: RateInterval }
  /** Antecedent gate (Gross 1998/2002): scale this step's impulses by (1 − strength). */
  | { kind: 'reappraisal'; strength: number }
  /**
   * Contract elevated unpleasant emotions toward baseline; pleasant ones untouched.
   * `strength` ∈ [0,1] is a keep-factor (events compose). Bridge maps reappraisal
   * (Gross 1998/2002; Ochsner 2002) and social buffering (Cohen & Wills 1985) here.
   */
  | { kind: 'affectRecovery'; strength: number }
  /** A damped emotional impulse on one emotion, magnitude in [-1,1]. */
  | { kind: 'affect'; emotion: EmotionId; magnitude: number }
  /** A set damped at once; the core damps each independently and couples them. */
  | { kind: 'affectSet'; deltas: Partial<Record<EmotionId, number>> }
  /** Absolute homeostatic target override (sleep / wake transition). */
  | { kind: 'sleepTarget'; mode: 'awake' | 'asleep' | 'hold' }
  /** A one-shot pressure dose (positive → toward ceiling), e.g. a cron sleepinessDelta. */
  | { kind: 'sleepDose'; points: number }
  /** A one-shot recovery dose toward the floor; the signed twin of sleepDose. */
  | { kind: 'sleepRelief'; points: number }
  /** Abstract output doses only; host converts text/voice/sticker/media counts before this point. */
  | { kind: 'outputDose'; sleep: number; friction: number }
  /** The local clock hour for the circadian term at this step. */
  | { kind: 'localHour'; hour: number };

/** Observable output of one step. */
export interface CoreOutput {
  state: CoreState;
  /** Independent intensity per emotion in (0,1). */
  intensities: Record<EmotionId, number>;
  /** Sleepiness before cue masking, bounded by the configured sleep range. */
  sleepiness: number;
  /** Circumplex projection of the current affect state. */
  coreAffect: { valence: number; arousal: number };
  /** Number of affect impulses applied this step. */
  applied: number;
  /** Number of affect impulses dropped (past cap or invalid). */
  ignored: number;
}

/** Default cap on the number of affect deltas accepted in one step. */
export const DEFAULT_AFFECT_CAP = 3;
