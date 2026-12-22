/**
 * The ONLY state transition. Pure: (state, now, cfg, events) → output; no host
 * concepts, no mutation of inputs, no throws.
 *
 * Event classes: MODE (sleepTarget/localHour) sets the interval law before
 * drift; RECOVERY (affectRecovery) contracts an already-formed unpleasant
 * response after drift; PULSES (affect/doses/output) are applied last under one
 * global affect cap. Reappraisal is an antecedent gate on this step's pulses.
 *
 * Order: drift → recovery → pulses → observe → advance clocks. Mood drift stays
 * OUT of logits (read-out projection only), preserving the exact semigroup.
 */
import { clamp, num, asRecord, relax, linearDrift, saturate, damped, circadian, logit, sigmoid } from './math.js';
import {
  EMOTION_IDS, AFFECT_POSITIONS, couplingMatrix, emotionIndex,
  type EmotionId,
} from './geometry.js';
import {
  DEFAULT_AFFECT_CAP,
  type CoreConfig, type CoreEvent, type CoreOutput, type CoreState,
} from './types.js';

/** Fresh state: every emotion at baseline, zero pressure, zero drift. */
export function initialState(cfg: CoreConfig, now = Date.now()): CoreState {
  const logits = {} as Record<EmotionId, number>;
  const slow = {} as Record<EmotionId, number>;
  for (const id of EMOTION_IDS) {
    logits[id] = logit(cfg.dynamics[id].baseline);
    slow[id] = 0;
  }
  const t = Number.isFinite(now) ? now : Date.now();
  return { logits, slow, S: cfg.sleep.floor, friction: 0, drift: 0, affectAt: t, sleepAt: t, frictionAt: t, driftAt: t };
}

/** Normalize stored state into a complete finite shape. */
export function sanitizeState(raw: unknown, cfg: CoreConfig, now = Date.now()): CoreState {
  const r = asRecord(raw);
  const t = Number.isFinite(now) ? now : Date.now();
  const lg = asRecord(r.logits);
  const sl = asRecord(r.slow);
  const logits = {} as Record<EmotionId, number>;
  const slow = {} as Record<EmotionId, number>;
  for (const id of EMOTION_IDS) {
    logits[id] = num(lg[id], logit(cfg.dynamics[id].baseline), -30, 30);
    slow[id] = num(sl[id], 0, -30, 30);
  }
  return {
    logits, slow,
    S: clamp(num(r.S, cfg.sleep.floor, -1e6, 1e6), cfg.sleep.floor, cfg.sleep.ceiling),
    friction: clamp(num(r.friction, 0, -1e6, 1e6), 0, 100),
    drift: clamp(num(r.drift, 0, -1e6, 1e6), -1, 0),
    affectAt: num(r.affectAt, t, 0, 1e15),
    sleepAt: num(r.sleepAt ?? r.sleepinessAt, t, 0, 1e15),
    frictionAt: num(r.frictionAt ?? r.irritationAt, t, 0, 1e15),
    driftAt: num(r.driftAt, t, 0, 1e15),
  };
}

const later = (t: number, prev: number): number => (t > prev ? t : prev);
const hours = (t: number, anchor: number): number => Math.max(0, (t - anchor) / 3_600_000);

type SleepMode = 'awake' | 'asleep' | 'hold';

/** Last explicit sleep target selects the mode for the elapsed interval. */
export function sleepModeFor(events: readonly CoreEvent[]): SleepMode {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event?.kind === 'sleepTarget') {
      return event.mode === 'asleep' || event.mode === 'hold' ? event.mode : 'awake';
    }
  }
  return 'awake';
}

interface Work extends CoreState {
  localHour: number;
  applied: number;
  ignored: number;
  /** Σ g(u)·valence(emotion) of accepted pulses — signed mood-congruent drive. */
  drive: number;
}

interface Pulse {
  id: EmotionId;
  /** Canonical index of `id`, cached to avoid repeated linear lookups. */
  index: number;
  g: number;
}

/** Antecedent reappraisal keep-factor (Gross 1998/2002): Π(1−s); no event → 1. */
function reappraisalFactor(events: CoreEvent[]): number {
  let keep = 1;
  for (const ev of events) {
    if (ev && ev.kind === 'reappraisal') {
      keep *= 1 - clamp(num(ev.strength, 0, 0, 1), 0, 1);
    }
  }
  return clamp(keep, 0, 1);
}

/** Combined survival factor of recovery requests; same algebra as the gate. */
function recoveryFactor(events: CoreEvent[]): number {
  let keep = 1;
  for (const ev of events) {
    if (ev && ev.kind === 'affectRecovery') {
      keep *= 1 - clamp(num(ev.strength, 0, 0, 1), 0, 1);
    }
  }
  return clamp(keep, 0, 1);
}

/**
 * Contract elevated unpleasant emotions toward baseline; fast and slow phases
 * share the keep-factor so the (logit, slow) decomposition stays consistent.
 * Released negative logit mass feeds the signed mood-drive channel.
 */
function applyAffectRecovery(w: Work, keep: number, cfg: CoreConfig): Work {
  if (keep >= 1) return w;
  const logits = { ...w.logits };
  const slow = { ...w.slow };
  let drive = 0;
  for (const id of EMOTION_IDS) {
    if (AFFECT_POSITIONS[id].valence >= 0) continue;
    const beta = logit(cfg.dynamics[id].baseline);
    const excess = logits[id] - beta;
    if (excess <= 0) continue;
    logits[id] = beta + excess * keep;
    slow[id] *= keep;
    const released = damped(excess * (1 - keep) / cfg.affect.gain, cfg.affect.dampK);
    drive += released * -AFFECT_POSITIONS[id].valence;
  }
  return { ...w, logits, slow, drive: w.drive + drive };
}

/**
 * Flatten affect events into independent damped pulses: damped BEFORE summation
 * so two half-strength inputs do not fuse into one full-strength input. `factor`
 * is the antecedent gate on raw magnitudes, before damping.
 */
function collectPulses(events: CoreEvent[], dampK: number, factor: number): Pulse[] {
  const pulses: Pulse[] = [];
  const push = (index: number, magnitude: unknown): void => {
    const g = damped(num(magnitude, 0, -1, 1) * factor, dampK);
    if (g !== 0) pulses.push({ id: EMOTION_IDS[index], index, g });
  };
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.kind === 'affect') {
      const idx = emotionIndex(ev.emotion);
      if (idx >= 0) push(idx, ev.magnitude);
    } else if (ev.kind === 'affectSet' && ev.deltas) {
      const src = asRecord(ev.deltas);
      for (let i = 0; i < EMOTION_IDS.length; i += 1) {
        const id = EMOTION_IDS[i];
        if (src[id] !== undefined) push(i, src[id]);
      }
    }
  }
  return pulses;
}

/** Apply damped pulses with wheel coupling and ONE global cap (strongest first). */
function applyAffect(w: Work, pulses: Pulse[], cfg: CoreConfig): Work {
  const ordered = [...pulses].sort((a, b) =>
    Math.abs(b.g) - Math.abs(a.g) || a.index - b.index);
  const accepted = ordered.slice(0, DEFAULT_AFFECT_CAP);
  const ignored = ordered.length - accepted.length;
  if (accepted.length === 0) return { ...w, ignored: w.ignored + ignored };

  const W = couplingMatrix(cfg.affect.coupling);
  const logits = { ...w.logits };
  const slow = { ...w.slow };
  let drive = 0;
  for (const pulse of accepted) {
    // Signed drive follows valence: positive lifts mood, negative lowers it.
    drive += pulse.g * AFFECT_POSITIONS[pulse.id].valence;
    const shift = cfg.affect.gain * pulse.g;
    const si = pulse.index;
    for (let j = 0; j < EMOTION_IDS.length; j += 1) {
      const target = EMOTION_IDS[j];
      const delta = shift * W[si][j];
      logits[target] = clamp(logits[target] + delta, -30, 30);
      slow[target] = clamp(slow[target] + (1 - cfg.affect.fastWeight) * delta, -30, 30);
    }
  }
  return {
    ...w, logits, slow, drive: w.drive + drive,
    applied: w.applied + accepted.length, ignored: w.ignored + ignored,
  };
}

/** Saturating homeostatic dose (Process S pressure); scale = ceiling − floor. */
function addSleep(S: number, dose: number, cfg: CoreConfig): number {
  return clamp(saturate(S, dose, cfg.sleep.ceiling, cfg.sleep.ceiling - cfg.sleep.floor), cfg.sleep.floor, cfg.sleep.ceiling);
}

/** Symmetric saturating relief toward the floor (recovery from a negative delta). */
function relieveSleep(S: number, dose: number, cfg: CoreConfig): number {
  const span = cfg.sleep.ceiling - cfg.sleep.floor;
  const x = cfg.sleep.floor + (S - cfg.sleep.floor) * Math.exp(-Math.max(0, dose) / span);
  return clamp(x, cfg.sleep.floor, cfg.sleep.ceiling);
}

/** Saturating friction dose into [0,100]. */
function addFriction(value: number, dose: number, cfg: CoreConfig): number {
  return clamp(saturate(value, dose, 100, cfg.friction.saturationScale), 0, 100);
}

/** Apply a non-affect pulse. MODE events are handled before drift and never reach here. */
function applyPulse(w: Work, ev: CoreEvent, cfg: CoreConfig): Work {
  if (!ev || typeof ev !== 'object') return w;
  switch (ev.kind) {
    case 'sleepDose':
      return { ...w, S: addSleep(w.S, Math.max(0, num(ev.points, 0, -1e6, 1e6)), cfg) };
    case 'sleepRelief':
      return { ...w, S: relieveSleep(w.S, num(ev.points, 0, -1e6, 1e6), cfg) };
    case 'outputDose': {
      // Doses arrive ALREADY converted by the host. The core applies the same
      // saturating maps as any other pulse and stays blind to output modality.
      const sleep = Math.max(0, num(ev.sleep, 0, 0, 1e6));
      const friction = Math.max(0, num(ev.friction, 0, 0, 1e6));
      return {
        ...w,
        S: sleep > 0 ? addSleep(w.S, sleep, cfg) : w.S,
        friction: friction > 0 ? addFriction(w.friction, friction, cfg) : w.friction,
      };
    }
    default:
      return w;
  }
}

/**
 * Baseline-weighted centroid of the anchors. Subtracting it makes rest read
 * (0,0); an unweighted mean would show spurious +valence at rest. Fixed for a
 * config, not a moving function of state.
 */
function circumplexOrigin(cfg: CoreConfig): Readonly<{ valence: number; arousal: number }> {
  let v = 0;
  let ar = 0;
  let mass = 0;
  for (const id of EMOTION_IDS) {
    const b = cfg.dynamics[id].baseline;
    v += AFFECT_POSITIONS[id].valence * b;
    ar += AFFECT_POSITIONS[id].arousal * b;
    mass += b;
  }
  return mass > 0
    ? Object.freeze({ valence: v / mass, arousal: ar / mass })
    : Object.freeze({ valence: 0, arousal: 0 });
}

/** Advance time from a monotonic `now`; clocks never move backwards. */
export function step(state: CoreState, now: number, cfg: CoreConfig, events: CoreEvent[] = []): CoreOutput {
  const t = Number.isFinite(now) ? now : Date.now();
  const s = sanitizeState(state, cfg, t);
  const list = Array.isArray(events) ? events : [];

  // MODE: determine interval parameters before advancing.
  const mode = sleepModeFor(list);
  let localHour = 12;
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.kind === 'localHour') {
      localHour = num(ev.hour, 12, 0, 23.999);
    }
  }
  let w: Work = { ...s, localHour, applied: 0, ignored: 0, drive: 0 };

  // 1. DRIFT — semigroup-exact relaxation from each subsystem's own clock.
  const a = cfg.affect;
  // fast/slow ratios multiply the base half-life (Verduyn 2009 onset/offset):
  // fast < 1 < slow; never invert fastRatio.
  const emDt = hours(t, s.affectAt);
  const logits = {} as Record<EmotionId, number>;
  const slow = {} as Record<EmotionId, number>;
  for (const id of EMOTION_IDS) {
    const dyn = cfg.dynamics[id];
    const beta = logit(dyn.baseline);
    const lamFast = Math.LN2 / Math.max(0.02, dyn.halfLifeHours * a.fastRatio);
    const lamSlow = Math.LN2 / Math.max(0.02, dyn.halfLifeHours * a.slowRatio);
    const fPrev = s.logits[id] - beta - s.slow[id];
    const sSlow = relax(s.slow[id], 0, lamSlow, emDt);
    const fNow = relax(fPrev, 0, lamFast, emDt);
    slow[id] = sSlow;
    logits[id] = clamp(beta + fNow + sSlow, -30, 30);
  }
  w = { ...w, logits, slow };

  // Process S: Borbély / Daan-Beersma-Borbély exponential approach to S∞ or S0.
  // Integrate actual elapsed segments. Partial resets can put the two clocks
  // at different points inside a segment. A boundary never creates a pulse.
  let sleepAt = s.sleepAt, driftAt = s.driftAt;
  function integrate(until: number, asleep: boolean, tauFactor: number, driftFactor: number) {
    const end = Math.min(t, until);
    if (end > sleepAt && mode !== 'hold') {
      const tau = asleep ? cfg.sleep.tauSleep : cfg.sleep.tauWake * tauFactor;
      w.S = relax(w.S, asleep ? cfg.sleep.floor : cfg.sleep.ceiling, 1 / tau, hours(end, sleepAt));
      sleepAt = end;
    }
    if (end > driftAt) {
      const dt = hours(end, driftAt);
      w.drift = asleep
        ? relax(w.drift, 0, Math.LN2 / a.sleepRecoveryHalfLifeHours, dt)
        : linearDrift(w.drift, a.driftPerHour * driftFactor, dt, a.driftFloor, 0);
      driftAt = end;
    }
  }
  for (const ev of list) {
    if (ev?.kind !== 'rateInterval' || !ev.interval) continue;
    const span = ev.interval;
    if (Number.isFinite(span.until)) integrate(span.until, span.asleep === true,
      num(span.tauWakeFactor, 1, 0.25, 2), num(span.driftFactor, 1, 0, 1));
  }
  integrate(t, mode === 'asleep', 1, 1);

  // Friction decay (independent scalar, own half-life).
  const frDt = hours(t, s.frictionAt);
  w = { ...w, friction: relax(w.friction, 0, Math.LN2 / cfg.friction.halfLifeHours, frDt) };

  // RECOVERY: after drift, before new pulses, so a same-turn stressor keeps its
  // own strength; the bridge's support buffer handles stress × support.
  w = applyAffectRecovery(w, recoveryFactor(list), cfg);

  // PULSES: one global affect cap; doses add through saturating maps.
  w = applyAffect(w, collectPulses(list, a.dampK, reappraisalFactor(list)), cfg);
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.kind === 'sleepDose' || ev.kind === 'sleepRelief' || ev.kind === 'outputDose') {
      w = applyPulse(w, ev, cfg);
    }
  }
  // Mood-congruent recovery: signed valence drive moves drift toward neutral.
  // Positive events lift it; negative events push it further down, bounded by driftFloor.
  if (w.drive !== 0) {
    w = { ...w, drift: clamp(w.drift + w.drive * a.moodRecovery, a.driftFloor, 0) };
  }

  // 3. OBSERVE.
  const intensities = {} as Record<EmotionId, number>;
  let vSum = 0;
  let arSum = 0;
  let mass = 0;
  for (const id of EMOTION_IDS) {
    const pos = AFFECT_POSITIONS[id];
    // Drift projects onto valence: negative drift lowers pleasant emotions and
    // lifts unpleasant ones — the single read-out channel of mood drift.
    const readout = w.logits[id] + a.driftGain * w.drift * pos.valence;
    const intensity = sigmoid(readout);
    intensities[id] = intensity;
    mass += intensity;
    vSum += pos.valence * intensity;
    arSum += pos.arousal * intensity;
  }
  // Intensity-weighted centroid relative to the config's resting baseline.
  const origin = circumplexOrigin(cfg);
  const valence = mass > 0 ? clamp(vSum / mass - origin.valence, -1, 1) : 0;
  const arousal = mass > 0 ? clamp(arSum / mass - origin.arousal, -1, 1) : 0;

  // Circadian alerting peaks at alertPeakHour → sleepiness minimal then, maximal 12h later.
  const circ = circadian(w.localHour, cfg.sleep.alertPeakHour);
  const sleepiness = clamp(w.S - cfg.sleep.circadianAmplitude * circ, cfg.sleep.floor, cfg.sleep.ceiling);

  // 4. CLOCKS.
  const next: CoreState = {
    logits: w.logits, slow: w.slow, S: w.S, friction: w.friction, drift: w.drift,
    affectAt: later(t, s.affectAt), sleepAt: later(t, s.sleepAt),
    frictionAt: later(t, s.frictionAt), driftAt: later(t, s.driftAt),
  };
  return { state: next, intensities, sleepiness, coreAffect: { valence, arousal }, applied: w.applied, ignored: w.ignored };
}
