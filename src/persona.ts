/**
 * Host-layer persona ids — mutually exclusive ways to name ONE Big-Five vector:
 * a built-in profile, a single-adjective basic persona, or a character (preset
 * or explicitly reported). The core stays untouched: it only ever sees a
 * five-dimension vector. This module is pure translation at the boundary.
 *
 * Every string persona has exactly ONE canonical id: a lowercase English word.
 * Chinese names, display labels and multi-word spellings are NOT ids and are
 * never accepted as such. `PERSONA_IDS` is the complete, closed list.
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
 *    only, not an id; it carries no weight in the core.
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
  /** The ONE accepted id: a lowercase English word. */
  id: string;
  /** Display label shown by config_query; never an accepted id. */
  label: string;
  adjectives: readonly string[];
}

export const CHARACTER_ARCHETYPES: readonly CharacterArchetype[] = Object.freeze([
  { id: 'sherlock', label: '福尔摩斯 (Sherlock Holmes)', adjectives: ['curious', 'calm', 'bold', 'withdrawn', 'diligent'] },
  { id: 'hermione', label: '赫敏 (Hermione Granger)', adjectives: ['diligent', 'curious', 'bold', 'sociable'] },
  { id: 'hamlet', label: '哈姆雷特 (Hamlet)', adjectives: ['emotional', 'withdrawn', 'curious', 'calm'] },
  { id: 'wukong', label: '孙悟空 (Sun Wukong)', adjectives: ['adventurous', 'bold', 'fiery', 'sociable'] },
  { id: 'daiyu', label: '林黛玉 (Lin Daiyu)', adjectives: ['emotional', 'withdrawn', 'gentle', 'curious'] },
  { id: 'spiderman', label: '蜘蛛侠 (Spider-Man)', adjectives: ['sociable', 'gentle', 'bold', 'diligent'] },
  { id: 'data', label: 'Data (Star Trek android)', adjectives: ['calm', 'diligent', 'curious', 'withdrawn'] },
  { id: 'zelda', label: '塞尔达 (Zelda)', adjectives: ['composed', 'curious', 'gentle', 'diligent'] },
  // 红楼梦
  { id: 'baoyu', label: '贾宝玉 (Jia Baoyu)', adjectives: ['curious', 'emotional', 'gentle', 'sociable'] },
  { id: 'baochai', label: '薛宝钗 (Xue Baochai)', adjectives: ['calm', 'diligent', 'gentle', 'composed', 'sociable'] },
  { id: 'xifeng', label: '王熙凤 (Wang Xifeng)', adjectives: ['bold', 'sociable', 'fiery', 'diligent'] },
  // 傲慢与偏见
  { id: 'elizabeth', label: '伊丽莎白 (Elizabeth Bennet)', adjectives: ['curious', 'bold', 'sociable', 'composed'] },
  { id: 'darcy', label: '达西 (Mr. Darcy)', adjectives: ['withdrawn', 'diligent', 'composed', 'calm'] },
  // 悲惨世界
  { id: 'valjean', label: '冉阿让 (Jean Valjean)', adjectives: ['diligent', 'gentle', 'composed', 'sociable'] },
  { id: 'javert', label: '沙威 (Inspector Javert)', adjectives: ['diligent', 'composed', 'withdrawn', 'fiery'] },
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
  CHARACTER_ARCHETYPES.map((c) => [c.id, c] as const),
);

export const CHARACTER_IDS: readonly string[] = Object.freeze(CHARACTER_ARCHETYPES.map((c) => c.id));

/**
 * The complete closed list of accepted string persona ids. One id per persona,
 * lowercase English only. Exposed to models through tool descriptions,
 * psyche_about, config_query and validation errors so ids are never guessed.
 */
export const PERSONA_IDS: readonly string[] = Object.freeze([
  ...PROFILE_IDS,
  ...BASIC_PERSONA_IDS,
  ...CHARACTER_IDS,
]);

/** Grouped view of the same ids, for model-facing explanations and docs. */
export const PERSONA_ID_GROUPS = Object.freeze({
  profile: PROFILE_IDS,
  basic: BASIC_PERSONA_IDS,
  character: CHARACTER_IDS,
});

/** Canonical id shape: one lowercase English word, optional digits/underscores. */
const PERSONA_ID_RE = /^[a-z][a-z0-9_]*$/;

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

/** Sanitize a display label for a custom vector; it is not a persona id. */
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
    const key = raw.trim();
    if (!PERSONA_ID_RE.test(key)) return null;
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
    const key = raw.trim();
    return PERSONA_ID_RE.test(key) && (PERSONA_IDS as readonly string[]).includes(key);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const n = normalizeBigFive(raw);
    const present = DIM_KEYS.filter((k) => n[k] !== undefined);
    if (present.length === 0) return false;
    return present.every((k) => typeof n[k] === 'number' && Number.isFinite(n[k]));
  }
  return false;
}
