/** Normalize direct deltas and discount repeated inputs. The caller owns
 * a working copy of the per-source history for this transition. */
import { clamp, EMOTION_IDS, type EmotionId } from '../core/index.js';
import type { AffectDeltaInput, RepeatReportRecord } from './types.js';

/** Repeat-report discount 🟡 I/O choice, 🔴 value; not habituation (rumination can intensify). */
export const REPEAT_DISCOUNT_RHO = 0.6;
/** Window within which repeats are discounted (ms). 🔴 engineering. */
export const REPEAT_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Channel limit for one direct report, separate from the core's batch cap. */
export const MAX_DIRECT_DELTAS = 3;
/** @deprecated Use MAX_DIRECT_DELTAS. */
export const ATTENTIONAL_FOCUS_CAPACITY = MAX_DIRECT_DELTAS;

/** Discount factor for the n-th same-emotion report (n>=1). I/O hygiene, not habituation. */
export function repeatDiscountFactor(count: number): number {
  const n = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
  return Math.pow(REPEAT_DISCOUNT_RHO, n - 1);
}

/** Clean discrete deltas: known emotions, finite, in [-1,1], top MAX_DIRECT_DELTAS by |value|. */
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
  for (const e of entries.slice(0, MAX_DIRECT_DELTAS)) out[e.id] = e.value;
  return out;
}

type Deltas = AffectDeltaInput['deltas'];

export function discountReport(
  records: Record<string, RepeatReportRecord>, deltas: Deltas,
  at: number, source: AffectDeltaInput['source'] | 'relation',
): Deltas {
  const ids = Object.keys(deltas) as EmotionId[];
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
  return out;
}
