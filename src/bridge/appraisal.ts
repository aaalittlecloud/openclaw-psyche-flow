/**
 * Dimensional appraisal (Smith & Ellsworth 1985, Yeo & Ong 2024).
 * Associations motivate directions only. All weights, products and mappings
 * to the available Plutchik channels are engineering assumptions.
 */
import { clamp, num, type BigFive, type EmotionId } from '../core/index.js';

export interface AppraisalRegulation {
  strategy: 'distraction' | 'reappraisal';
  strength: number;
}

interface AppraisalContext {
  personality?: BigFive;
  regulation?: AppraisalRegulation;
}

export const AGENCIES = ['self', 'other', 'circumstance', 'unknown'] as const;
export interface Appraisal {
  relevance: number;
  goalImpact: number;
  certainty: number;
  control: number;
  agency: (typeof AGENCIES)[number];
  unexpectedness: number;
}

export interface Evaluation {
  basis: 'reported' | 'eventPrior';
  dimensions: Appraisal;
  /** Report stays intact. This is the control estimate used for affect only. */
  effectiveControl?: number;
  regulation?: AppraisalRegulation & { attenuation: number };
  /** Context multipliers use the relationship BEFORE observing this event. */
  threatGain: number;
  intensity: number;
  deltas: Partial<Record<EmotionId, number>>;
}

export function readAppraisal(raw: Record<string, unknown>): Appraisal | null {
  const { relevance, goalImpact, certainty, control, agency = 'unknown', unexpectedness = 0 } = raw;
  const valid = (v: unknown, min = 0): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= 1;
  if (
    !valid(relevance) ||
    !valid(goalImpact, -1) ||
    !valid(certainty) ||
    !valid(control) ||
    !valid(unexpectedness) ||
    !AGENCIES.some((a) => a === agency)
  )
    return null;
  return { relevance, goalImpact, certainty, control, agency: agency as Appraisal['agency'], unexpectedness };
}

// Schneider et al. (2012) and Gunthert et al. (1999) motivate directions.
// Uncertainty weighting and the control proxy are engineering assumptions.
// The slope stays positive even at extreme traits. Endpoints are fixed.
function perceivedControl(d: Appraisal, traits: BigFive): number {
  const c = d.control;
  if (d.goalImpact >= 0 || d.relevance === 0) return c;
  const bias = 0.06 * num(traits.openness, 0, -1, 1) - 0.12 * num(traits.neuroticism, 0, -1, 1);
  return c + bias * (1 - d.certainty) * 4 * c * (1 - c);
}

// Approximate rating contrasts above the scale floor (PMC4590533).
// Pool the two mild conditions. Linear interpolation on this engine's
// obstruction scale is a design choice, not a fit to individual trials.
export function appraisalAttenuation(r: AppraisalRegulation, obstruction: number): number {
  const high = clamp((obstruction - 0.25) / 0.6, 0, 1);
  const peak = r.strategy === 'distraction' ? 0.35 : 0.29;
  return num(r.strength, 0, 0, 1) * (0.27 + (peak - 0.27) * high);
}

/** One appraisal produces candidates. Repeat discount, support, impulse sensitivity,
 * wheel coupling and the global pulse cap still have exactly one owner each. */
export function evaluate(
  dimensions: Appraisal,
  intensity = 1,
  threatGain = 1,
  basis: Evaluation['basis'] = 'reported',
  context: AppraisalContext = {},
): Evaluation {
  const { relevance, goalImpact, certainty, agency, unexpectedness } = dimensions;
  const control = context.personality ? perceivedControl(dimensions, context.personality) : dimensions.control;
  const weight = relevance * intensity;
  const gain = weight * Math.max(0, goalImpact);
  const obstruction = weight * Math.max(0, -goalImpact);
  const regulation = obstruction > 0 && context.regulation
    ? { ...context.regulation, attenuation: appraisalAttenuation(context.regulation, obstruction) }
    : undefined;
  const loss = obstruction * threatGain * (1 - (regulation?.attenuation ?? 0));
  const other = agency === 'other';
  const deltas: Evaluation['deltas'] = {};
  const add = (id: EmotionId, value: number) => {
    if (Number.isFinite(value) && value > 0) deltas[id] = clamp(value, 0, 1);
  };
  add('joy', gain * certainty * 0.65);
  add('anticipation', gain * (1 - certainty) * 0.6);
  if (other) add('trust', gain * certainty * 0.24);
  add('fear', loss * (1 - certainty) * (0.75 - 0.4 * control));
  add('sadness', loss * certainty * (0.65 - 0.5 * control));
  if (other) add('anger', loss * certainty * (0.23 + 0.42 * control));
  add('surprise', weight * unexpectedness * 0.45);
  return {
    basis, dimensions, intensity, threatGain, deltas,
    ...(context.personality ? { effectiveControl: control } : {}),
    ...(regulation ? { regulation } : {}),
  };
}
