/**
 * Host text utilities. Numeric guards come from the single core implementation.
 */
export { clamp, num } from './core/math.js';

/** Deep freeze (returns the same object for chaining). */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

/** Strip Unicode control (Cc) and format (Cf, incl. newline, zero-width, bidi overrides) chars to prevent prompt-injection escapes. */
const CONTROL_CHARS_RE = /\p{Cc}|\p{Cf}/gu;

/**
 * Sanitize user-controllable text before it enters the prompt/context: strip control/format
 * chars + trim + optional per-codepoint truncation. Non-string input → empty string; never throws.
 */
export function sanitizeInlineText(input: unknown, maxChars?: number): string {
  let s = typeof input === 'string' ? input : '';
  s = s.replace(CONTROL_CHARS_RE, '').trim();
  if (maxChars !== undefined && maxChars > 0) {
    const chars = [...s];
    if (chars.length > maxChars) s = chars.slice(0, maxChars).join('');
  }
  return s;
}
