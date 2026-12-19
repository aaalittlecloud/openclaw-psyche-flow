/**
 * Host-side output metering — the ONLY place that knows outputs are made of
 * text, voice, stickers and media.
 *
 * The scientific core must never learn these units: it accepts abstract
 * sleep/friction doses. This module converts between the two. It is pure,
 * has no state, and lives outside `core/` so the core stays host-agnostic.
 */
import { num } from './utils.js';
import type { OutputCounts, OutputRates, OutputRateSet } from './types.js';

export type { OutputCounts, OutputRates, OutputRateSet };

/**
 * Default output-cost rates — HOST configuration, not core parameters.
 * Voice carries a higher weight than plain text because speech sustains an
 * extra motor/attentional load; the exact ratios are 🔴 engineering.
 */
export const DEFAULT_OUTPUT_RATES: Readonly<OutputRateSet> = Object.freeze({
  sleep: Object.freeze({ textPerChar: 0.02, voicePerChar: 0.035, stickerPerItem: 0.01, mediaPerItem: 0.5 }),
  friction: Object.freeze({ textPerChar: 0.05, voicePerChar: 0.08, stickerPerItem: 0.02, mediaPerItem: 1 }),
});

/** Sanitize one channel's rates; invalid fields fall back independently. */
export function sanitizeOutputRates(raw: unknown, fallback: Readonly<OutputRates>): OutputRates {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    textPerChar: num(r.textPerChar, fallback.textPerChar, 0, 10),
    voicePerChar: num(r.voicePerChar, fallback.voicePerChar, 0, 10),
    stickerPerItem: num(r.stickerPerItem, fallback.stickerPerItem, 0, 100),
    mediaPerItem: num(r.mediaPerItem, fallback.mediaPerItem, 0, 100),
  };
}

/**
 * Read output rates from `sleep.fatigueRates` / `friction.rates` on top of a
 * base, keeping them host-side. The core never sees these field names.
 */
export function resolveOutputRates(
  raw: Record<string, unknown>,
  base: Readonly<OutputRateSet> = DEFAULT_OUTPUT_RATES,
): OutputRateSet {
  const sleepRaw = raw.sleep && typeof raw.sleep === 'object' && !Array.isArray(raw.sleep)
    ? raw.sleep as Record<string, unknown> : {};
  const frictionRaw = raw.friction && typeof raw.friction === 'object' && !Array.isArray(raw.friction)
    ? raw.friction as Record<string, unknown> : {};
  return {
    sleep: sanitizeOutputRates(sleepRaw.fatigueRates, base.sleep),
    friction: sanitizeOutputRates(frictionRaw.rates, base.friction),
  };
}

/** Convert host output counts into the two abstract doses the core accepts. */
export function outputDosesOf(counts: OutputCounts, rates: Readonly<OutputRateSet>): { sleep: number; friction: number } {
  const txt = Math.max(0, Number(counts.textLength) || 0);
  const voice = Math.max(0, Number(counts.voiceChars) || 0);
  const sticker = Math.max(0, Number(counts.stickerCount) || 0);
  const media = Math.max(0, Number(counts.mediaCount) || 0);
  const f = rates.sleep;
  const r = rates.friction;
  return {
    sleep: txt * f.textPerChar + voice * f.voicePerChar + sticker * f.stickerPerItem + media * f.mediaPerItem,
    friction: txt * r.textPerChar + voice * r.voicePerChar + sticker * r.stickerPerItem + media * r.mediaPerItem,
  };
}
