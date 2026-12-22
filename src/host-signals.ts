/**
 * Host-event → PsycheInput adapter (opt-in).
 *
 * Only STRUCTURAL outcome facts supplied by the host are read: a tool call's
 * error flag and a message delivery's success flag. Message text, tool params
 * and results are NEVER inspected — no text→emotion inference exists here.
 *
 * Every output is an ordinary `affectDelta` input, so signals travel through
 * the SAME adapter gates and the single core.step() as self-reports and cron
 * events. There is no parallel mutation path.
 *
 * Human research is a DIRECTIONAL design prior only (outcome feedback modulates
 * affect; negative feedback weighs more than positive — Baumeister 2001;
 * frustration/negative feedback → negative affect). All magnitudes are 🔴
 * engineering, deliberately small, and capped, because human findings do NOT
 * license claims about how an artificial agent "feels" about its own tool calls.
 */
import type { EmotionId } from './core/index.js';
import type { PsycheInput } from './bridge/index.js';

/** A host-side outcome fact. `id` is the dedupe key (toolCallId / messageId). */
export interface HostSignalFact {
  /** One of the closed set of mappable structural outcomes. */
  kind: 'toolFailure' | 'toolSuccess' | 'deliveryFailure' | 'deliverySuccess';
  /** Stable host id used to dedupe retries; empty id disables dedupe for that fact. */
  id: string;
  at: number;
}

/** Per-fact deltas, 🔴 engineering magnitudes on the core's −1..1 scale. */
const FACT_DELTAS: Readonly<Record<HostSignalFact['kind'], Readonly<Partial<Record<EmotionId, number>>>>> = Object.freeze({
  // A failed tool call / failed delivery: mild setback, not a full stressor.
  toolFailure: Object.freeze({ sadness: 0.10, anger: 0.05 }),
  deliveryFailure: Object.freeze({ sadness: 0.08, fear: 0.04 }),
  // Success is deliberately faint — a busy agent must not drift manic from
  // ordinary tool traffic. 🟡 direction / 🔴 magnitude.
  toolSuccess: Object.freeze({ anticipation: 0.03 }),
  deliverySuccess: Object.freeze({ anticipation: 0.02 }),
});

/**
 * Absolute magnitude of one fact's mapped deltas, for audit only.
 * It never feeds back into state; it only lets /psyche diagnostics show what
 * dose a recorded outcome fact would carry. 🔴 engineering magnitude.
 */
export function signalDose(fact: HostSignalFact): number {
  if (!fact || typeof fact !== 'object') return 0;
  const delta = FACT_DELTAS[(fact as HostSignalFact).kind];
  if (!delta) return 0;
  let total = 0;
  for (const v of Object.values(delta) as Array<number | undefined>) {
    if (Number.isFinite(v)) total += Math.abs(v as number);
  }
  return Math.round(total * 1000) / 1000;
}

/** Cap on the summed magnitude of one emotion after folding a batch. 🔴 */
export const MAX_SIGNAL_DELTA = 0.25;

/** Max dedupe ids retained per agent (bounded FIFO). */
export const MAX_SEEN_SIGNALS = 128;

/** Dedupe window: an id is ignored if seen within this period (ms). 🔴 */
export const SIGNAL_DEDUPE_MS = 6 * 60 * 60 * 1000;

/**
 * Fold a batch of host outcome facts into at most one affectDelta input.
 * Pure and total: bad facts are dropped, deltas are clamped, and the batch is
 * capped so a burst of tool traffic cannot saturate an emotion.
 */
export function hostSignalInputs(facts: readonly HostSignalFact[], now: number): PsycheInput[] {
  if (!Array.isArray(facts) || facts.length === 0) return [];
  const sum: Partial<Record<EmotionId, number>> = {};
  for (const f of facts) {
    if (!f || typeof f !== 'object') continue;
    const kind = (f as HostSignalFact).kind;
    const delta = FACT_DELTAS[kind];
    if (!delta) continue;
    for (const [id, v] of Object.entries(delta) as Array<[EmotionId, number]>) {
      sum[id] = Math.max(-MAX_SIGNAL_DELTA, Math.min(MAX_SIGNAL_DELTA, (sum[id] ?? 0) + v));
    }
  }
  const deltas: Partial<Record<EmotionId, number>> = {};
  for (const [id, v] of Object.entries(sum) as Array<[EmotionId, number]>) {
    const rounded = Math.round(v * 1000) / 1000;
    if (rounded !== 0) deltas[id] = rounded;
  }
  if (Object.keys(deltas).length === 0) return [];
  const at = Number.isFinite(now) ? now : Date.now();
  return [{ kind: 'affectDelta', at, deltas, source: 'host' }];
}

/** Whether a dedupe id is fresh at `now` given the bounded ledger. */
export function isSignalFresh(
  seen: Readonly<Record<string, number>>,
  id: string,
  now: number,
): boolean {
  if (!id) return true;
  const t = Number(seen[id]);
  return !(Number.isFinite(t) && Number.isFinite(now) && now - t < SIGNAL_DEDUPE_MS);
}

/** Prune and bound once per batch. Stable sorting preserves FIFO on ties. */
function pruneSignals(seen: Record<string, number>, now: number): Record<string, number> {
  const entries = Object.entries(seen).filter(([key, t]) =>
    key !== '' && key !== '__proto__' && key !== 'constructor' && key !== 'prototype'
    && Number.isFinite(t) && Number.isFinite(now) && now - t < SIGNAL_DEDUPE_MS);
  entries.sort((a, b) => a[1] - b[1]);
  return Object.fromEntries(entries.slice(-MAX_SEEN_SIGNALS));
}

/** Count the first occurrence only, even when a retry arrives before the next prompt. */
export function partitionSignals(
  seen: Readonly<Record<string, number>>,
  queued: readonly HostSignalFact[],
  now: number,
) {
  const fresh: HostSignalFact[] = [];
  const deduped: HostSignalFact[] = [];
  const next = { ...seen };
  for (const fact of queued) {
    if (!isSignalFresh(next, fact.id, now)) {
      deduped.push(fact);
      continue;
    }
    fresh.push(fact);
    if (fact.id) next[fact.id] = now;
  }
  return { fresh, deduped, nextSeen: pruneSignals(next, now) };
}

/** Record a single id using the same retention rules as a prompt batch. */
export function markSignal(
  seen: Readonly<Record<string, number>>,
  id: string,
  now: number,
): Record<string, number> {
  return pruneSignals({ ...seen, [id]: now }, now);
}
