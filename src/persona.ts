/**
 * Host-layer persona ids — mutually exclusive ways to name ONE Big-Five vector:
 * a basic persona (whole-vector preset or adjective marker), a character
 * persona (frozen vector), or an explicitly reported vector. The core stays
 * untouched: it only ever sees a five-dimension vector. This module is pure
 * translation at the boundary.
 *
 * Every string persona has exactly ONE canonical id: a lowercase English word.
 * Chinese names, display labels and multi-word spellings are NOT ids and are
 * never accepted as such. `PERSONA_IDS` is the complete, closed list.
 *
 * 1. BASIC personas — a single everyday adjective ("optimistic", "calm", ...).
 *    The lexical hypothesis (Goldberg 1990; Digman 1990; Costa & McCrae 1992)
 *    is why a single adjective can name a personality at all: Big Five was
 *    derived FROM adjectives. Each vector is built as:
 *      🟢 one PRIMARY factor — the adjective is a lexical marker of it;
 *      🟡 at most two SECONDARY factors — weaker, literature-plausible links;
 *      🔴 the magnitudes — engineering calibration, not measured loadings.
 *    Dimensions with no literature-supported link are exactly 0. The per-item
 *    evidence is exported as `BASIC_PERSONA_EVIDENCE` so it is visible in code
 *    and machine-checkable, not hidden in a blanket comment.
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

/**
 * Single-adjective basic personas → Big-Five vector.
 *
 * 🟢 PRIMARY = the factor the adjective lexically marks (Goldberg 1990;
 * Digman 1990; Costa & McCrae 1992 facet definitions).
 * 🟡 SECONDARY = a weaker, literature-plausible association; see the evidence
 * map below. 🔴 Every magnitude is engineering calibration, not a measured
 * factor loading. Unsupported dimensions are exactly 0.
 */
export const BASIC_PERSONAS: Readonly<Record<string, Readonly<BigFive>>> = Object.freeze({
  optimistic:  { openness: 0,    conscientiousness: 0,    extraversion: 0.40, agreeableness: 0.20, neuroticism: -0.65 },
  calm:        { openness: 0,    conscientiousness: 0,    extraversion: 0,    agreeableness: 0,    neuroticism: -0.75 },
  bold:        { openness: 0,    conscientiousness: 0,    extraversion: 0.70, agreeableness: -0.25, neuroticism: 0 },
  gentle:      { openness: 0,    conscientiousness: 0,    extraversion: 0,    agreeableness: 0.75, neuroticism: -0.20 },
  curious:     { openness: 0.75, conscientiousness: 0,    extraversion: 0.20, agreeableness: 0,    neuroticism: 0 },
  diligent:    { openness: 0,    conscientiousness: 0.80, extraversion: 0,    agreeableness: 0,    neuroticism: 0 },
  sociable:    { openness: 0,    conscientiousness: 0,    extraversion: 0.75, agreeableness: 0.20, neuroticism: 0 },
  withdrawn:   { openness: 0,    conscientiousness: 0,    extraversion: -0.75, agreeableness: 0,   neuroticism: 0.20 },
  emotional:   { openness: 0,    conscientiousness: 0,    extraversion: -0.20, agreeableness: 0,   neuroticism: 0.75 },
  fiery:       { openness: 0,    conscientiousness: 0,    extraversion: 0.20, agreeableness: -0.40, neuroticism: 0.70 },
  composed:    { openness: 0,    conscientiousness: 0.25, extraversion: 0,    agreeableness: 0,    neuroticism: -0.70 },
  adventurous: { openness: 0.65, conscientiousness: -0.20, extraversion: 0.60, agreeableness: 0,  neuroticism: 0 },
});

/**
 * Per-adjective evidence, exported so the 🟢/🟡/🔴 distinction is visible in
 * code and checkable by tests instead of living only in a header comment.
 * `primary` MUST be the largest-magnitude dimension of that basic vector.
 */
export interface BasicPersonaEvidence {
  /** 🟢 lexical marker factor (Goldberg 1990; Digman 1990; Costa & McCrae 1992). */
  primary: keyof BigFive;
  /** 🟡 weaker literature-plausible links; 🔴 their magnitudes are engineering. */
  secondary: readonly (keyof BigFive)[];
  /** Why this mapping is plausible; never a claim of measured loadings. */
  note: string;
}

export const BASIC_PERSONA_EVIDENCE: Readonly<Record<string, BasicPersonaEvidence>> = Object.freeze({
  optimistic:  { primary: 'neuroticism',      secondary: ['extraversion', 'agreeableness'], note: 'not a core lexical marker; modelled as low N with PA/warmth facets (Watson & Clark 1992)' },
  calm:        { primary: 'neuroticism',      secondary: [], note: 'low-N / emotional-stability marker' },
  bold:        { primary: 'extraversion',     secondary: ['agreeableness'], note: 'assertiveness facet of E; lower A is the approach-vs-warmth tradeoff' },
  gentle:      { primary: 'agreeableness',    secondary: ['neuroticism'], note: 'A marker; mild low-N is plausible, not a primary loading' },
  curious:     { primary: 'openness',         secondary: ['extraversion'], note: 'O marker (intellectual curiosity); mild E is a weaker association' },
  diligent:    { primary: 'conscientiousness', secondary: [], note: 'C marker; no other dimension asserted' },
  sociable:    { primary: 'extraversion',     secondary: ['agreeableness'], note: 'E marker (warmth/gregariousness); mild A is a weaker association' },
  withdrawn:   { primary: 'extraversion',     secondary: ['neuroticism'], note: 'low-E marker; mild high N is a weaker, non-primary link' },
  emotional:   { primary: 'neuroticism',      secondary: ['extraversion'], note: 'N marker; lower PA follows Watson & Clark 1992' },
  fiery:       { primary: 'neuroticism',      secondary: ['agreeableness', 'extraversion'], note: 'high N + low A (irritability); approach activation is a weaker link' },
  composed:    { primary: 'neuroticism',      secondary: ['conscientiousness'], note: 'low-N marker; mild C is a weaker association, not a primary loading' },
  adventurous: { primary: 'openness',         secondary: ['extraversion', 'conscientiousness'], note: 'O+E marker pair; mild low C is a weaker association' },
});

/** Adjective-marker ids; disjoint from the six whole-vector basic persona ids. */
export const BASIC_PERSONA_IDS: readonly string[] = Object.freeze(Object.keys(BASIC_PERSONAS));

/**
 * CHARACTER personas — well-known FICTIONAL figures only (no real people).
 * Their Big-Five vectors are CALIBRATION CONSTANTS: computed once offline from
 * the adjective vectors and centrality weights recorded in `CHARACTER_DERIVATION`,
 * then frozen here. Resolution performs no arithmetic and no re-derivation.
 * These are CREATIVE PRESETS, not measurements of any character. A model/user
 * may override at any time by supplying { name, O,C,E,A,N } explicitly.
 */
/** adjective id → centrality weight (1..3, higher = more diagnostic). */
export type WeightedAdjectives = Readonly<Record<string, number>>;

/** Contextual helper for the derivation record. */
const weights = (map: WeightedAdjectives): WeightedAdjectives => map;

export interface CharacterArchetype {
  /** The ONE accepted id: a lowercase English word. */
  id: string;
  /** Display label shown by config_query; never an accepted id. */
  label: string;
  /** Frozen vector — the only thing the core consumes. */
  vector: Readonly<BigFive>;
}

export const CHARACTER_ARCHETYPES: readonly CharacterArchetype[] = Object.freeze([
  { id: 'sherlock', label: '福尔摩斯 (Sherlock Holmes)', vector: { openness: 0.25, conscientiousness: 0.1778, extraversion: 0.1, agreeableness: -0.0417, neuroticism: -0.1028 } },
  { id: 'hermione', label: '赫敏 (Hermione Granger)', vector: { openness: 0.2, conscientiousness: 0.32, extraversion: 0.2933, agreeableness: -0.0233, neuroticism: 0 } },
  { id: 'hamlet', label: '哈姆雷特 (Hamlet)', vector: { openness: 0.15, conscientiousness: 0, extraversion: -0.24, agreeableness: 0, neuroticism: 0.2533 } },
  { id: 'wukong', label: '孙悟空 (Sun Wukong)', vector: { openness: 0.2167, conscientiousness: -0.0667, extraversion: 0.5767, agreeableness: -0.1067, neuroticism: 0.14 } },
  { id: 'daiyu', label: '林黛玉 (Lin Daiyu)', vector: { openness: 0.1406, conscientiousness: 0, extraversion: -0.2125, agreeableness: 0.1875, neuroticism: 0.2344 } },
  { id: 'spiderman', label: '蜘蛛侠 (Spider-Man)', vector: { openness: 0, conscientiousness: 0.2133, extraversion: 0.34, agreeableness: 0.2033, neuroticism: -0.0533 } },
  { id: 'data', label: 'Data (Star Trek android)', vector: { openness: 0.15, conscientiousness: 0.2133, extraversion: -0.16, agreeableness: 0, neuroticism: -0.1467 } },
  { id: 'zelda', label: '塞尔达 (Zelda)', vector: { openness: 0.1406, conscientiousness: 0.2781, extraversion: 0.0375, agreeableness: 0.1875, neuroticism: -0.2687 } },
  // 红楼梦
  { id: 'baoyu', label: '贾宝玉 (Jia Baoyu)', vector: { openness: 0.1875, conscientiousness: 0, extraversion: 0.1281, agreeableness: 0.225, neuroticism: 0.1844 } },
  { id: 'baochai', label: '薛宝钗 (Xue Baochai)', vector: { openness: 0, conscientiousness: 0.2472, extraversion: 0.0833, agreeableness: 0.1889, neuroticism: -0.3639 } },
  { id: 'xifeng', label: '王熙凤 (Wang Xifeng)', vector: { openness: 0, conscientiousness: 0.25, extraversion: 0.3656, agreeableness: -0.125, neuroticism: 0.175 } },
  // 傲慢与偏见
  { id: 'elizabeth', label: '伊丽莎白 (Elizabeth Bennet)', vector: { openness: 0.2143, conscientiousness: 0.0536, extraversion: 0.4179, agreeableness: -0.0286, neuroticism: -0.15 } },
  { id: 'darcy', label: '达西 (Mr. Darcy)', vector: { openness: 0, conscientiousness: 0.2625, extraversion: -0.2344, agreeableness: 0, neuroticism: -0.2531 } },
  // 悲惨世界
  { id: 'valjean', label: '冉阿让 (Jean Valjean)', vector: { openness: 0, conscientiousness: 0.2625, extraversion: 0.1406, agreeableness: 0.2719, neuroticism: -0.2375 } },
  { id: 'javert', label: '沙威 (Inspector Javert)', vector: { openness: 0, conscientiousness: 0.3125, extraversion: -0.0906, agreeableness: -0.1, neuroticism: 0.0375 } },
]);

/**
 * Offline derivation record for the frozen vectors above: how each character
 * was calibrated from adjective vectors and centrality weights. NOT used at
 * runtime; tests verify the frozen values still match this record.
 */
export const CHARACTER_DERIVATION: Readonly<Record<string, WeightedAdjectives>> = Object.freeze({
  sherlock: weights({ curious: 3, calm: 1.5, bold: 1.5, withdrawn: 1, diligent: 2 }),
  hermione: weights({ diligent: 3, curious: 2, bold: 1.5, sociable: 1 }),
  hamlet: weights({ emotional: 3, withdrawn: 2, curious: 1.5, calm: 1 }),
  wukong: weights({ adventurous: 2.5, bold: 2, fiery: 1.5, sociable: 1.5 }),
  daiyu: weights({ emotional: 2.5, withdrawn: 2, gentle: 2, curious: 1.5 }),
  spiderman: weights({ sociable: 2, gentle: 2, bold: 1.5, diligent: 2 }),
  data: weights({ calm: 2, diligent: 2, curious: 1.5, withdrawn: 2 }),
  zelda: weights({ composed: 2.5, curious: 1.5, gentle: 2, diligent: 2 }),
  baoyu: weights({ curious: 2, emotional: 2.5, gentle: 2, sociable: 1.5 }),
  baochai: weights({ calm: 1.5, diligent: 2, gentle: 2, composed: 2.5, sociable: 1 }),
  xifeng: weights({ bold: 2, sociable: 1.5, fiery: 2, diligent: 2.5 }),
  elizabeth: weights({ curious: 2, bold: 2, sociable: 1.5, composed: 1.5 }),
  darcy: weights({ withdrawn: 2.5, diligent: 2, composed: 2, calm: 1.5 }),
  valjean: weights({ diligent: 2, gentle: 2.5, composed: 2, sociable: 1.5 }),
  javert: weights({ diligent: 2.5, composed: 2, withdrawn: 1.5, fiery: 2 }),
});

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
  /** Display label for config_query: basic persona id or character name. */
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
 * Precedence: whole-vector preset > adjective marker > character > plain vector.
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
      return { vector: { ...char.vector }, label: char.label, kind: 'character' };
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
