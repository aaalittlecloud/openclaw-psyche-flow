/**
 * Host-layer personality aliases — mutually exclusive ways to name ONE Big-Five
 * vector: a built-in profile, a single-adjective basic persona, or a character
 * (preset or explicitly reported). The core stays untouched: it only ever sees
 * a five-dimension vector. This module is pure translation at the boundary.
 *
 * 1. BASIC personas — a single everyday adjective ("optimistic", "calm", ...).
 *    The lexical hypothesis (Goldberg 1990; Digman 1990) is why a single
 *    adjective can name a personality at all: Big Five was derived FROM
 *    adjectives. The adjective→vector values here are ENGINEERING calibration
 *    (🟡 direction, 🔴 magnitude), not measured individual data.
 *
 * 2. CHARACTER personas — either a PRESET fictional figure (approximated from
 *    descriptive adjectives; a creative preset, not a measurement) or a custom
 *    { name, O,C,E,A,N } whose five numbers are reported explicitly by the
 *    model/user. The plugin never infers a real person's psychology from a
 *    name — that would be an unscientific guess. `name` is a display label
 *    only; it carries no weight in the core.
 *
 * All forms resolve to the same shape; exactly one is in force at a time.
 */
import { PROFILE_IDS, personalityOf, normalizeBigFive, type BigFive } from './core/index.js';

/** Single-adjective basic personas → Big-Five vector. Engineering calibration. */
export const BASIC_PERSONAS: Readonly<Record<string, Readonly<BigFive>>> = Object.freeze({
  optimistic:  { openness: 0.35, conscientiousness: 0.30, extraversion: 0.50, agreeableness: 0.45, neuroticism: -0.45 },
  calm:        { openness: 0.10, conscientiousness: 0.45, extraversion: 0.05, agreeableness: 0.40, neuroticism: -0.70 },
  bold:        { openness: 0.40, conscientiousness: 0.10, extraversion: 0.65, agreeableness: 0.05, neuroticism: -0.25 },
  gentle:      { openness: 0.25, conscientiousness: 0.30, extraversion: 0.10, agreeableness: 0.70, neuroticism: -0.15 },
  curious:     { openness: 0.75, conscientiousness: 0.15, extraversion: 0.30, agreeableness: 0.30, neuroticism: 0.00 },
  diligent:    { openness: 0.20, conscientiousness: 0.80, extraversion: 0.10, agreeableness: 0.35, neuroticism: -0.20 },
  sociable:    { openness: 0.30, conscientiousness: 0.20, extraversion: 0.70, agreeableness: 0.55, neuroticism: -0.10 },
  withdrawn:   { openness: 0.15, conscientiousness: 0.20, extraversion: -0.60, agreeableness: 0.20, neuroticism: 0.25 },
  emotional:   { openness: 0.60, conscientiousness: 0.05, extraversion: -0.15, agreeableness: 0.55, neuroticism: 0.60 },
  fiery:       { openness: 0.20, conscientiousness: -0.30, extraversion: 0.35, agreeableness: -0.35, neuroticism: 0.80 },
  composed:    { openness: 0.05, conscientiousness: 0.75, extraversion: 0.15, agreeableness: 0.55, neuroticism: -0.50 },
  adventurous: { openness: 0.65, conscientiousness: -0.20, extraversion: 0.60, agreeableness: 0.10, neuroticism: 0.05 },
});

/** Basic-adjective ids; deliberately disjoint from the six built-in profile ids. */
export const BASIC_PERSONA_IDS: readonly string[] = Object.freeze(Object.keys(BASIC_PERSONAS));

/**
 * Preset CHARACTER personas — well-known FICTIONAL figures only (no real
 * people). Each is approximated by a short list of descriptive adjectives; its
 * vector is the mean of those adjectives' vectors. This is TWO layers of
 * engineering calibration (adjective→vector, then character→adjectives) and is
 * a CREATIVE PRESET, not a measurement of any character. A model/user may
 * override it at any time by supplying { name, O,C,E,A,N } explicitly.
 */
export interface CharacterArchetype {
  /** Canonical machine id (lowercase ascii). */
  id: string;
  /** Display label shown by config_query. */
  label: string;
  /** All accepted string spellings: id, Chinese name, English name. */
  aliases: readonly string[];
  adjectives: readonly string[];
}

export const CHARACTER_ARCHETYPES: readonly CharacterArchetype[] = Object.freeze([
  { id: 'sherlock', label: '福尔摩斯 (Sherlock Holmes)', aliases: ['sherlock', '福尔摩斯', 'sherlock holmes'], adjectives: ['curious', 'calm', 'bold', 'withdrawn', 'diligent'] },
  { id: 'hermione', label: '赫敏 (Hermione Granger)', aliases: ['hermione', '赫敏', 'hermione granger'], adjectives: ['diligent', 'curious', 'bold', 'sociable'] },
  { id: 'hamlet', label: '哈姆雷特 (Hamlet)', aliases: ['hamlet', '哈姆雷特'], adjectives: ['emotional', 'withdrawn', 'curious', 'calm'] },
  { id: 'wukong', label: '孙悟空 (Sun Wukong)', aliases: ['wukong', '孙悟空', 'sun wukong'], adjectives: ['adventurous', 'bold', 'fiery', 'sociable'] },
  { id: 'daiyu', label: '林黛玉 (Lin Daiyu)', aliases: ['daiyu', '林黛玉', 'lin daiyu'], adjectives: ['emotional', 'withdrawn', 'gentle', 'curious'] },
  { id: 'spiderman', label: '蜘蛛侠 (Spider-Man)', aliases: ['spiderman', '蜘蛛侠', 'spider-man', 'spider man'], adjectives: ['sociable', 'gentle', 'bold', 'diligent'] },
  { id: 'data', label: 'Data (Star Trek)', aliases: ['data', '皮卡德数据', 'star trek data'], adjectives: ['calm', 'diligent', 'curious', 'withdrawn'] },
  { id: 'zelda', label: '塞尔达 (Zelda)', aliases: ['zelda', '塞尔达'], adjectives: ['composed', 'curious', 'gentle', 'diligent'] },
]);

function characterVector(adjectives: readonly string[]): BigFive {
  const out = { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: 0 };
  const list = adjectives.filter((a) => BASIC_PERSONAS[a]);
  if (list.length === 0) return out;
  for (const a of list) {
    const v = BASIC_PERSONAS[a];
    out.openness += v.openness;
    out.conscientiousness += v.conscientiousness;
    out.extraversion += v.extraversion;
    out.agreeableness += v.agreeableness;
    out.neuroticism += v.neuroticism;
  }
  for (const k of Object.keys(out) as (keyof BigFive)[]) out[k] = +(out[k] / list.length).toFixed(4);
  return out;
}

const CHARACTER_BY_ID: ReadonlyMap<string, CharacterArchetype> = new Map(
  CHARACTER_ARCHETYPES.flatMap((c) => c.aliases.map((a) => [a.toLowerCase(), c] as const)),
);

export const CHARACTER_IDS: readonly string[] = Object.freeze(CHARACTER_ARCHETYPES.map((c) => c.id));

export type PersonaKind = 'profile' | 'basic' | 'character' | 'vector';

export interface ResolvedPersona {
  /** The ONLY thing the core consumes. */
  vector: BigFive;
  /** Display label for config_query: profile name, adjective, or character name. */
  label: string | null;
  kind: PersonaKind;
}

const DIM_KEYS = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'neuroticism'] as const;

function asBigFive(raw: unknown): BigFive | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const n = normalizeBigFive(raw);
  if (DIM_KEYS.some((k) => typeof n[k] !== 'number' || !Number.isFinite(n[k]))) return null;
  return personalityOf(n);
}

/** Sanitize a display name for a character persona. */
export function personaName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return s.length >= 1 && s.length <= 80 ? s : null;
}

/**
 * Resolve any accepted personality input into one vector + display label.
 * Precedence: built-in profile > basic adjective > named character > plain vector.
 * Returns null only when the input cannot name a complete personality.
 */
export function resolvePersona(raw: unknown): ResolvedPersona | null {
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if ((PROFILE_IDS as readonly string[]).includes(key)) {
      return { vector: personalityOf(key), label: key, kind: 'profile' };
    }
    if (BASIC_PERSONA_IDS.includes(key)) {
      return { vector: { ...BASIC_PERSONAS[key] }, label: key, kind: 'basic' };
    }
    const char = CHARACTER_BY_ID.get(key);
    if (char) {
      return { vector: characterVector(char.adjectives), label: char.label, kind: 'character' };
    }
    return null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const vec = asBigFive(raw);
    if (!vec) return null;
    const name = personaName((raw as Record<string, unknown>).name);
    if (name) return { vector: vec, label: name, kind: 'character' };
    return { vector: vec, label: null, kind: 'vector' };
  }
  return null;
}

/**
 * Whether a personality input is an accepted form (for patch validation).
 * Objects are candidates if they carry at least one Big-Five key with finite
 * numbers; completeness and range are checked by config-patch so it can emit a
 * precise "missing:" or "number in -1..1" error.
 */
export function isPersonaInput(raw: unknown): boolean {
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    return (PROFILE_IDS as readonly string[]).includes(key)
      || BASIC_PERSONA_IDS.includes(key)
      || CHARACTER_BY_ID.has(key);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const n = normalizeBigFive(raw);
    const present = DIM_KEYS.filter((k) => n[k] !== undefined);
    if (present.length === 0) return false;
    return present.every((k) => typeof n[k] === 'number' && Number.isFinite(n[k]));
  }
  return false;
}
