/**
 * Bottom of the dependency graph: total, deterministic numerical primitives.
 * Where marked, F(t1+t2) = F(t2)∘F(t1) (exact semigroup).
 */

/** Clamp to [lo, hi]; non-finite → lo. */
export function clamp(v: unknown, lo: number, hi: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  const a = Math.min(lo, hi);
  const b = Math.max(lo, hi);
  return Math.min(b, Math.max(a, n));
}

/** Finite number in [lo,hi], else `fallback` (itself clamped) — result is always in range. */
export function num(v: unknown, fallback: number, lo: number, hi: number): number {
  const n = Number(v);
  return clamp(Number.isFinite(n) ? n : fallback, lo, hi);
}

/** Plain mutable record, or {} for null / arrays / primitives. Shared guard for config and state. */
export function asRecord(v: unknown): Record<string, unknown> {
  return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : {};
}

/** sigmoid(x) = 1/(1+e^-x), numerically stable. */
export function sigmoid(x: number): number {
  if (!Number.isFinite(x)) return 0.5;
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/** logit(p) for p in (0,1), clamped away from the endpoints. */
export function logit(p: number): number {
  const q = clamp(p, 1e-4, 1 - 1e-4);
  return Math.log(q / (1 - q));
}

/**
 * x' = target + (x − target)·exp(−rate·dt); semigroup-exact.
 * Used for emotion phase decay and Process S (Daan 1984).
 */
export function relax(x: number, target: number, rate: number, dtHours: number): number {
  const x0 = Number.isFinite(x) ? x : target;
  const r = Math.max(0, Number.isFinite(rate) ? rate : 0);
  const dt = Math.max(0, Number.isFinite(dtHours) ? dtHours : 0);
  if (r === 0 || dt === 0) return x0;
  return target + (x0 - target) * Math.exp(-r * dt);
}

/**
 * x' = ceiling − (ceiling − x)·exp(−dose/scale); semigroup-exact in dose.
 * Used for homeostatic pressure and friction; non-positive scale is a no-op.
 */
export function saturate(x: number, dose: number, ceiling: number, scale: number): number {
  const x0 = Number.isFinite(x) ? x : 0;
  const d = Math.max(0, Number.isFinite(dose) ? dose : 0);
  if (d === 0 || !Number.isFinite(scale) || scale <= 0) return x0;
  return ceiling - (ceiling - x0) * Math.exp(-d / scale);
}

/**
 * g(u) = tanh(k·u)/tanh(k), odd and bounded on [−1,1]; input is clamped first.
 * Each stimulus is damped independently, so stimuli superpose additively.
 * Non-finite input → 0.
 */
export function damped(u: number, k: number): number {
  const x = Number.isFinite(u) ? clamp(u, -1, 1) : 0;
  const kk = Math.max(0.01, Number.isFinite(k) ? k : 2.5);
  return Math.tanh(kk * x) / Math.tanh(kk);
}

/**
 * x' = clamp(x − slope·dt, lo, hi). Linear form from Jangraw 2023 (n=28,482);
 * the clamp prevents minutes-scale extrapolation. Retraction semigroup.
 */
export function linearDrift(x: number, slope: number, dtHours: number, lo = -1, hi = 0): number {
  const x0 = Number.isFinite(x) ? clamp(x, lo, hi) : 0;
  const s = Math.max(0, Number.isFinite(slope) ? slope : 0);
  const dt = Math.max(0, Number.isFinite(dtHours) ? dtHours : 0);
  return clamp(x0 - s * dt, lo, hi);
}

/** Cosine circadian signal in [-1,1], peak at `peakHour`, period 24h. */
export function circadian(hour: number, peakHour: number): number {
  const h = Number.isFinite(hour) ? hour : 0;
  const p = Number.isFinite(peakHour) ? peakHour : 0;
  return Math.cos((2 * Math.PI * (h - p)) / 24);
}
