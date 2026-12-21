/**
 * PsycheFlow core — defaults, empirical anchors, sanitizers and personality.
 *
 * Grounding (every mapping is labelled by the strength of its evidence):
 *  - BASE_HALFLIVES encode the ORDERING reported by Scherer & Wallbott (1994)
 *    and Verduyn (2009): surprise/fear/disgust shortest, sadness longest. The
 *    absolute hours are scaled up for a conversational agent's clock.
 *  - DRIFT_SLOPE_PER_HOUR is derived from Jangraw et al. 2023 (Nature Human
 *    Behaviour, 19 cohorts, n=28,482): −13.8% mood over 7.3 min of quiet rest.
 *  - τw = 18.2 h, τs = 4.2 h from Daan, Beersma & Borbély (1984).
 *  - Personality is Big Five, not the four humours. Extraversion→positive and
 *    Neuroticism→negative baseline follow Watson & Clark (1992); recovery-rate
 *    differences follow Hemenover (2003). Weaker mappings are marked below.
 *
 * ZERO host imports. Every sanitizer is total and returns finite values.
 */
import { clamp, num, asRecord } from './math.js';
import { AFFECT_POSITIONS, EMOTION_IDS, type EmotionId } from './geometry.js';
import type {
  AffectConfig, BigFive, CoreConfig, DynamicsMap, EmotionDynamics,
  FrictionConfig, IndividualTraits, ProfileId, SleepConfig,
} from './types.js';

/** Jangraw 2023: 0.138 of the mood scale lost in 7.3 minutes of quiet rest. */
export const DRIFT_SLOPE_PER_HOUR = 0.138 / (7.3 / 60);

export const PROFILE_IDS: readonly ProfileId[] = [
  'moderate', 'balanced', 'resilient', 'reactive', 'steady', 'sensitive',
];

const ZERO_BIG_FIVE: Readonly<BigFive> = Object.freeze({
  openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: 0,
});

/**
 * Convenient Big-Five coordinate sets for simulation; not personality "types".
 * `moderate` is the DEFAULT: a nonzero, mildly warm and stable vector so a fresh
 * agent reads as initialized rather than as a broken zero vector. `balanced` is
 * retained as the explicit neutral (all-zero) option.
 */
const PROFILES: Readonly<Record<ProfileId, Readonly<BigFive>>> = Object.freeze({
  moderate: { openness: 0.20, conscientiousness: 0.30, extraversion: 0.15, agreeableness: 0.25, neuroticism: -0.15 },
  balanced: ZERO_BIG_FIVE,
  resilient: { openness: 0.3, conscientiousness: 0.7, extraversion: 0.5, agreeableness: 0.4, neuroticism: -0.8 },
  reactive: { openness: 0.2, conscientiousness: -0.4, extraversion: 0.3, agreeableness: -0.3, neuroticism: 0.9 },
  steady: { openness: -0.2, conscientiousness: 0.8, extraversion: 0.1, agreeableness: 0.6, neuroticism: -0.4 },
  sensitive: { openness: 0.8, conscientiousness: -0.2, extraversion: -0.3, agreeableness: 0.7, neuroticism: 0.6 },
});

export const DEFAULT_AFFECT: Readonly<AffectConfig> = Object.freeze({
  coupling: 0.6,
  fastWeight: 0.72,
  fastRatio: 0.18,
  slowRatio: 3.5,
  gain: 1.2,
  dampK: 2.5,
  driftPerHour: DRIFT_SLOPE_PER_HOUR,
  /** Lab slope is valid for minutes, not hours; clamp idle decline at a mild floor. 🔴 */
  driftFloor: -0.35,
  /**
   * Sleep recovers affective reactivity overnight (Walker & van der Helm 2009;
   * Yoo 2007). 🔴 half-life is engineering; sleep uses recovery, waking rest
   * uses linear decline.
   */
  sleepRecoveryHalfLifeHours: 2.5,
  /** Mood-congruent recovery rate on signed valence drive; the only path back from −1. */
  moodRecovery: 0.18,
  /** Read-out gain of drift on valence, independent of impulse gain. */
  driftGain: 1.2,
});

const DEFAULT_SLEEP: Readonly<SleepConfig> = Object.freeze({
  ceiling: 100,
  floor: 0,
  tauWake: 18.2,
  tauSleep: 4.2,
  circadianAmplitude: 8,
  /** 17:00 alerting peak → sleepiness MAXIMUM ≈ 05:00 (the human 4–6am low point). */
  alertPeakHour: 17,
});

const DEFAULT_FRICTION: Readonly<FrictionConfig> = Object.freeze({
  halfLifeHours: 4.5,
  saturationScale: 100,
});

/**
 * Half-life ORDER follows the literature; absolute hours are an agent-scale
 * expansion of effects measured in seconds/minutes. Canonical emotion order.
 */
const BASE_HALFLIVES: Readonly<Record<EmotionId, number>> = Object.freeze({
  surprise: 0.20, fear: 0.50, disgust: 0.60, anger: 1.20,
  joy: 1.50, anticipation: 3.00, trust: 6.00, sadness: 8.00,
});

/** Balanced baselines in (0,1). */
const BASE_BASELINES: Readonly<Record<EmotionId, number>> = Object.freeze({
  joy: 0.14, trust: 0.16, fear: 0.10, surprise: 0.12,
  sadness: 0.10, disgust: 0.09, anger: 0.09, anticipation: 0.13,
});

/** Resolve a whole-vector preset id, a partial Big-Five vector, or anything → a full vector. */
export function personalityOf(raw: unknown): BigFive {
  if (raw === undefined || raw === null || raw === '') {
    return { ...PROFILES.moderate };
  }
  if (typeof raw === 'string' && PROFILE_IDS.includes(raw as ProfileId)) {
    return { ...PROFILES[raw as ProfileId] };
  }
  const r = normalizeBigFive(raw);
  return {
    openness: num(r.openness, 0, -1, 1),
    conscientiousness: num(r.conscientiousness, 0, -1, 1),
    extraversion: num(r.extraversion, 0, -1, 1),
    agreeableness: num(r.agreeableness, 0, -1, 1),
    neuroticism: num(r.neuroticism, 0, -1, 1),
  };
}

/** Big Five → core parameters. Coefficients marked "engineering" are calibrations. */
type DerivedConfig = Omit<CoreConfig, 'personality'>;

function shapeOf(p: BigFive): DerivedConfig {
  // Hemenover 2003: recovery rate is a stable individual difference; higher
  // Neuroticism slows it. Conscientiousness→faster recovery is a weaker assumption.
  const recovery = clamp(1 + 0.45 * p.neuroticism - 0.20 * p.conscientiousness, 0.5, 1.8);
  const dynamics = {} as DynamicsMap;
  for (const id of EMOTION_IDS) {
    const v = AFFECT_POSITIONS[id].valence;
    const positive = Math.max(0, v);
    const negative = Math.max(0, -v);
    // Watson & Clark 1992: Extraversion→PA, Neuroticism→NA. Agreeableness on
    // trust/anger is a weaker, domain-specific assumption (engineering).
    const agreeBias = id === 'trust' ? 0.05 * p.agreeableness : id === 'anger' ? -0.05 * p.agreeableness : 0;
    const baseline = BASE_BASELINES[id] + 0.055 * positive * p.extraversion
      + 0.055 * negative * p.neuroticism + agreeBias;
    dynamics[id] = sanitizeDynamicsEntry({
      baseline,
      halfLifeHours: BASE_HALFLIVES[id] * recovery,
    });
  }
  const affect = sanitizeAffect({
    ...DEFAULT_AFFECT,
    // Reactivity rises with Neuroticism (weaker for Extraversion) — engineering scale.
    gain: 1 + 0.30 * p.neuroticism + 0.10 * p.extraversion,
    // Conscientiousness mildly buffers the rest-day drift — engineering assumption.
    driftPerHour: DEFAULT_AFFECT.driftPerHour * clamp(1 - 0.25 * p.conscientiousness, 0.6, 1.4),
  });
  // Homeostatic time constants are species-typical in the human literature; they
  // are NOT linearly reparameterized by Big Five dimensions here.
  const sleep = sanitizeSleep(DEFAULT_SLEEP);
  const friction = sanitizeFriction({
    ...DEFAULT_FRICTION,
    halfLifeHours: DEFAULT_FRICTION.halfLifeHours * clamp(1 + 0.30 * p.neuroticism, 0.6, 1.4),
  });
  return { dynamics, affect, sleep, friction };
}

/** Canonical short aliases accepted for the five dimensions (model-facing). */
const BIG_FIVE_ALIASES: Readonly<Record<string, keyof BigFive>> = Object.freeze({
  O: 'openness', C: 'conscientiousness', E: 'extraversion',
  A: 'agreeableness', N: 'neuroticism',
});

/** Normalize a Big-Five vector: short aliases and full names both accepted. */
export function normalizeBigFive(raw: unknown): Record<string, unknown> {
  const r = asRecord(raw);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(r)) {
    const canonical = BIG_FIVE_ALIASES[key] ?? key;
    if ((Object.values(BIG_FIVE_ALIASES) as string[]).includes(canonical as string)) {
      out[canonical] = value;
    }
  }
  return out;
}

/**
 * Group-level demographic nudges applied AFTER Big-Five derivation.
 *
 * AGE — Socioemotional Selectivity Theory (Carstensen 1993/2003) and the
 *   positivity-effect meta-analysis (Reed et al. 2014) reliably find that older
 *   adults report fewer intense negative emotions and favour positive material;
 *   reappraisal use rises with age (Gross et al. 1997; Ando 2014). BUT the direct
 *   age effect on affect is small (<1% of variance, Mroczek 2001) and partly
 *   mediated by health and regulation. So: a gentle monotonic decrease in
 *   negative baselines and gain, a gentle increase in recovery, capped at ±0.20
 *   of the parameter. Anchored at 25, saturated by age 75. 🟢 direction / 🔴 size.
 *
 * SEX — Meta-analyses find women report somewhat more negative affect and use
 *   more regulation strategies (Tamres 2002; Costa 1987), but effects are small,
 *   mediated by rumination/stressor appraisal, and vary by culture (Ando 2014).
 *   So: a tiny shift on negative baselines and gain only, with a hard ±0.10 cap.
 *   null = no effect. 🔴 engineering, low confidence — opt-in, never a default.
 *
 * Neither pathway touches sleep constants, coupling, or the affect geometry.
 */
function demographicModulation(cfg: DerivedConfig, traits: IndividualTraits): DerivedConfig {
  const dynamics = {} as DynamicsMap;
  for (const id of EMOTION_IDS) {
    const neg = Math.max(0, -AFFECT_POSITIONS[id].valence);
    let baseline = cfg.dynamics[id].baseline;
    let halfLife = cfg.dynamics[id].halfLifeHours;
    if (traits.age !== null) {
      const decades = (traits.age - 25) / 10;
      const t = clamp(decades / 5, -1, 1); // 25 -> 0, 75 -> +1, children -> negative
      baseline *= 1 - 0.12 * neg * t;      // negative baselines ease with age
      halfLife *= 1 - 0.08 * neg * t;      // negative feelings recover a little sooner
    }
    if (traits.sex === 'female') {
      baseline *= 1 + 0.06 * neg;
    } else if (traits.sex === 'male') {
      baseline *= 1 - 0.04 * neg;
    }
    dynamics[id] = sanitizeDynamicsEntry({ ...cfg.dynamics[id], baseline, halfLifeHours: halfLife });
  }
  let gain = cfg.affect.gain;
  if (traits.age !== null) {
    const t = clamp((traits.age - 25) / 50, -1, 1);
    gain *= 1 - 0.10 * t;                  // reactivity dips modestly with age
  }
  if (traits.sex === 'female') gain *= 1 + 0.05;
  else if (traits.sex === 'male') gain *= 1 - 0.03;
  const affect = sanitizeAffect({ ...cfg.affect, gain });
  return { dynamics, affect, sleep: cfg.sleep, friction: cfg.friction };
}

/** Produce a complete core config from a preset id or a Big-Five vector. */
export function coreConfigFor(input: unknown, individual?: IndividualTraits): CoreConfig {
  const personality = personalityOf(input);
  const derived = shapeOf(personality);
  const modulated = individual
    ? demographicModulation(derived, individual)
    : derived;
  return { personality, ...modulated };
}

/** Deep-merge explicit overrides over a derived config. Unknown keys are dropped. */
export function mergeCoreConfig(base: CoreConfig, overrides: unknown, individual?: IndividualTraits): CoreConfig {
  const o = asRecord(overrides);
  const personality = o.personality === undefined ? base.personality : personalityOf(o.personality);
  const seed = o.personality === undefined ? base : coreConfigFor(personality, individual);
  const dynamics = {} as DynamicsMap;
  const dynRaw = asRecord(o.dynamics);
  for (const id of EMOTION_IDS) {
    dynamics[id] = sanitizeDynamicsEntry({ ...seed.dynamics[id], ...asRecord(dynRaw[id]) });
  }
  const sleep = sanitizeSleep({ ...seed.sleep, ...asRecord(o.sleep) });
  const friction = sanitizeFriction({ ...seed.friction, ...asRecord(o.friction) });
  return {
    personality,
    dynamics,
    affect: sanitizeAffect({ ...seed.affect, ...asRecord(o.affect) }),
    sleep,
    friction,
  };
}

export function sanitizeDynamicsEntry(raw: unknown): EmotionDynamics {
  const r = asRecord(raw);
  return {
    baseline: num(r.baseline, 0.1, 0.001, 0.999),
    halfLifeHours: num(r.halfLifeHours, 1, 0.02, 720),
  };
}

export function sanitizeAffect(raw: unknown): AffectConfig {
  const r = asRecord(raw);
  const d = DEFAULT_AFFECT;
  return {
    coupling: num(r.coupling, d.coupling, 0, 1),
    fastWeight: num(r.fastWeight, d.fastWeight, 0, 1),
    fastRatio: num(r.fastRatio, d.fastRatio, 0.01, 1),
    slowRatio: num(r.slowRatio, d.slowRatio, 1, 20),
    gain: num(r.gain, d.gain, 0.1, 4),
    dampK: num(r.dampK, d.dampK, 0.5, 6),
    driftPerHour: num(r.driftPerHour, d.driftPerHour, 0, 10),
    driftFloor: num(r.driftFloor, d.driftFloor, -1, 0),
    sleepRecoveryHalfLifeHours: num(r.sleepRecoveryHalfLifeHours, d.sleepRecoveryHalfLifeHours, 0.02, 720),
    moodRecovery: num(r.moodRecovery, d.moodRecovery, 0, 2),
    driftGain: num(r.driftGain, d.driftGain, 0, 4),
  };
}

export function sanitizeSleep(raw: unknown): SleepConfig {
  const r = asRecord(raw);
  const d = DEFAULT_SLEEP;
  const ceiling = num(r.ceiling, d.ceiling, 1, 1000);
  const floor = Math.min(num(r.floor, d.floor, 0, 1000), ceiling - 1);
  return {
    ceiling,
    floor,
    tauWake: num(r.tauWake, d.tauWake, 0.1, 720),
    tauSleep: num(r.tauSleep, d.tauSleep, 0.1, 720),
    circadianAmplitude: num(r.circadianAmplitude, d.circadianAmplitude, 0, 50),
    alertPeakHour: clamp(num(r.alertPeakHour, d.alertPeakHour, 0, 23.999), 0, 23.999),
  };
}

export function sanitizeFriction(raw: unknown): FrictionConfig {
  const r = asRecord(raw);
  const d = DEFAULT_FRICTION;
  return {
    halfLifeHours: num(r.halfLifeHours, d.halfLifeHours, 0.02, 720),
    saturationScale: num(r.saturationScale, d.saturationScale, 1, 1000),
  };
}

/** One-line Big-Five report for a preset id or vector. */
export function profileLine(id: unknown): string {
  const p = personalityOf(id);
  return `Big Five: O ${p.openness.toFixed(2)}, C ${p.conscientiousness.toFixed(2)}, `
    + `E ${p.extraversion.toFixed(2)}, A ${p.agreeableness.toFixed(2)}, N ${p.neuroticism.toFixed(2)}.`;
}
