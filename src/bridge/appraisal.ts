/**
 * Dimensional appraisal (Smith & Ellsworth 1985, Yeo & Ong 2024).
 * Associations motivate directions only. All weights, products and mappings
 * to the available Plutchik channels are engineering assumptions.
 */
import { clamp, type EmotionId } from '../core/index.js';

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

/** One appraisal produces candidates. Repeat discount, support, personality,
 * wheel coupling and the global pulse cap still have exactly one owner each. */
export function evaluate(
  dimensions: Appraisal,
  intensity = 1,
  threatGain = 1,
  basis: Evaluation['basis'] = 'reported',
): Evaluation {
  const { relevance, goalImpact, certainty, control, agency, unexpectedness } = dimensions;
  const weight = relevance * intensity;
  const gain = weight * Math.max(0, goalImpact);
  const loss = weight * Math.max(0, -goalImpact) * threatGain;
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
  return { basis, dimensions, intensity, threatGain, deltas };
}
