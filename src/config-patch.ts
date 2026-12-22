/**
 * Validation for `psyche_config` patches.
 *
 * Model fields use the core's names: personality / dynamics / affect / sleep /
 * friction. Direct state writes are not patch keys; mood changes go through
 * `psyche_report(kind=affect)` and cron events. Deep numeric validation is delegated to the
 * core's sanitizers at resolve time; here we enforce patch shape and ranges.
 */
import { asRecord, DEFAULT_AFFECT, DEFAULT_FRICTION, DEFAULT_SLEEP, EMOTION_IDS, normalizeBigFive } from './core/index.js';
import type { AgentOverrides } from './types.js';
import { isPersonaInput, personaName, PERSONA_IDS } from './persona.js';
import { ensureEventIds, sanitizeEvents, validateEventEntry, validateEventGroups } from './events.js';
import { isValidTimezone } from './schedule.js';

const ALLOWED_KEYS = [
  'personality', 'timezone', 'randomEventsEnabled', 'randomEvents',
  'dynamics', 'affect', 'sleep', 'friction', 'initialSleepiness',
  'age', 'voiceOutput', 'stickersOutput',
] as const;

export interface ConfigPatchValidation {
  filtered: Record<string, unknown>;
  ignored: string[];
  error?: string;
}

/** Validate one patch; `maxEntries` caps an inline randomEvents array. Never throws. */
export function validateConfigPatch(raw: unknown, maxEntries = 50): ConfigPatchValidation {
  const filtered: Record<string, unknown> = {};
  const ignored: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { filtered, ignored, error: 'patch must be an object' };
  }
  const patch = raw as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    if ((ALLOWED_KEYS as readonly string[]).includes(key)) filtered[key] = patch[key];
    else ignored.push(key);
  }
  if (Object.keys(filtered).length === 0) {
    return { filtered, ignored, error: ignored.length > 0 ? `No modifiable fields (unknown keys: ${ignored.join(', ')})` : 'patch must not be empty' };
  }

  const invalid = (key: string, value: unknown, expected: string): string =>
    `Invalid ${key}: ${JSON.stringify(value)}; expected ${expected}`;
  const numberField = (key: string, value: unknown, lo: number, hi: number): string | null =>
    (typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi)
      ? null : invalid(key, value, `a number in ${lo}..${hi}`);
  const boolField = (key: string, value: unknown): string | null =>
    typeof value === 'boolean' ? null : invalid(key, value, 'a boolean');

  for (const [key, [lo, hi]] of Object.entries({
    initialSleepiness: [0, 100],
    age: [1, 120],
  })) {
    if (!(key in filtered)) continue;
    if (key === 'age' && filtered[key] === null) continue; // explicit clear
    const err = numberField(key, filtered[key], lo, hi);
    if (err) return { filtered, ignored, error: err };
  }
  for (const key of ['randomEventsEnabled', 'voiceOutput', 'stickersOutput']) {
    if (!(key in filtered)) continue;
    const err = boolField(key, filtered[key]);
    if (err) return { filtered, ignored, error: err };
  }
  if ('timezone' in filtered && !isValidTimezone(filtered.timezone)) {
    return { filtered, ignored, error: invalid('timezone', filtered.timezone, 'an IANA name such as Asia/Shanghai or UTC') };
  }

  if ('personality' in filtered) {
    const p = filtered.personality;
    if (!isPersonaInput(p)) {
      return { filtered, ignored, error: invalid('personality', p,
        `exactly ONE lowercase English persona id from: ${PERSONA_IDS.join(', ')}; or a complete custom vector with all five dimensions (O,C,E,A,N) and an optional display name`) };
    }
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      const vec = normalizeBigFive(p);
      const dims = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'];
      const missing = dims.filter((d) => vec[d] === undefined);
      if (missing.length > 0) {
        return { filtered, ignored, error: invalid('personality', p, `all five dimensions (missing: ${missing.join(', ')})`) };
      }
      for (const d of dims) {
        const v = vec[d];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < -1 || v > 1) {
          return { filtered, ignored, error: invalid(`personality.${d}`, v, 'a number in -1..1') };
        }
      }
      const clean: Record<string, unknown> = Object.fromEntries(dims.map((d) => [d, vec[d]]));
      const name = personaName((p as Record<string, unknown>).name);
      if (name) clean.name = name;
      filtered.personality = clean;
    }
  }

  if ('randomEvents' in filtered) {
    const events = filtered.randomEvents;
    if (!Array.isArray(events)) {
      return { filtered, ignored, error: invalid('randomEvents', events, 'an array of events; use psyche_event action=set to edit events') };
    }
    if (events.length > maxEntries) {
      return { filtered, ignored, error: invalid('randomEvents', `${events.length} entries`, `at most ${maxEntries} events`) };
    }
    const problems: string[] = [];
    const cleaned: unknown[] = [];
    const ids = new Set<string>();
    for (const [i, rawEvent] of ensureEventIds(events).entries()) {
      const v = validateEventEntry(rawEvent, false);
      if (!v.ok) { problems.push(`randomEvents[${i}]: ${v.error}`); continue; }
      const id = v.entry?.id as string;
      if (ids.has(id)) { problems.push(`randomEvents[${i}]: duplicate id "${id}"`); continue; }
      ids.add(id);
      const item = sanitizeEvents([v.entry])[0];
      if (!item) { problems.push(`randomEvents[${i}]: invalid after sanitize`); continue; }
      cleaned.push(item);
    }
    if (problems.length > 0) return { filtered, ignored, error: problems.join('; ') };
    const groups = validateEventGroups(cleaned);
    if (groups) return { filtered, ignored, error: groups.error || 'Random event exclusive group probability sum exceeds 1' };
    filtered.randomEvents = cleaned;
  }

  // Model groups: object-of-numbers shape checks. The core sanitizer clamps ranges.
  const numericGroup = (key: string, shape: object): string | null => {
    if (!(key in filtered)) return null;
    const value = filtered[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(key, value, 'an object');
    for (const [field, v] of Object.entries(value as Record<string, unknown>)) {
      if (!Object.hasOwn(shape, field)) return invalid(`${key}.${field}`, v, `a field from ${Object.keys(shape).join(', ')}`);
      if (typeof v !== 'number' || !Number.isFinite(v)) return invalid(`${key}.${field}`, v, 'a finite number');
    }
    return null;
  };
  for (const [key, shape] of Object.entries({ affect: DEFAULT_AFFECT, sleep: DEFAULT_SLEEP, friction: DEFAULT_FRICTION })) {
    const err = numericGroup(key, shape);
    if (err) return { filtered, ignored, error: err };
  }
  if ('dynamics' in filtered) {
    const d = filtered.dynamics;
    if (!d || typeof d !== 'object' || Array.isArray(d)) {
      return { filtered, ignored, error: invalid('dynamics', d, 'an object keyed by emotion id') };
    }
    for (const [id, val] of Object.entries(d as Record<string, unknown>)) {
      if (!(EMOTION_IDS as readonly string[]).includes(id)) {
        return { filtered, ignored, error: invalid('dynamics key', id, `one of ${EMOTION_IDS.join(', ')}`) };
      }
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        return { filtered, ignored, error: invalid(`dynamics.${id}`, val, 'an object') };
      }
      for (const [field, value] of Object.entries(val)) {
        if (!['baseline', 'halfLifeHours'].includes(field) || !Number.isFinite(value)) {
          return { filtered, ignored, error: invalid(`dynamics.${id}.${field}`, value, 'a finite baseline or halfLifeHours') };
        }
      }
    }
  }
  return { filtered, ignored };
}

/** Merge only the validated, explicit agent overrides. Materializing a resolved
 * profile here would prevent later template edits reaching inherited fields. */
export function patchAgentOverrides(previous: AgentOverrides, patch: Record<string, unknown>): AgentOverrides {
  const next = { ...previous, ...patch };
  if (typeof patch.timezone === 'string') next.timezone = patch.timezone.trim();
  if (typeof patch.age === 'number') next.age = Math.round(patch.age);
  for (const key of ['affect', 'sleep', 'friction'] as const) {
    if (key in patch) next[key] = { ...asRecord(previous[key]), ...asRecord(patch[key]) };
  }
  if ('dynamics' in patch) {
    const dynamics = { ...asRecord(previous.dynamics) };
    for (const [id, entry] of Object.entries(asRecord(patch.dynamics))) {
      dynamics[id] = { ...asRecord(dynamics[id]), ...asRecord(entry) };
    }
    next.dynamics = dynamics;
  }
  return next;
}
