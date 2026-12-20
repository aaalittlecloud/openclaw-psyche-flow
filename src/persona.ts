/**
 * Host-layer persona ids — ONE hardcoded table, ONE resolution path.
 *
 * Every accepted string id maps directly to a Big-Five vector here. The
 * comments below group entries for readers; the code has no category field,
 * no category dispatch, and no per-category arrays. Resolution is a single
 * lookup, and the core only ever sees the five-dimension vector.
 *
 * Every id is a lowercase English word. Chinese names, display labels and
 * multi-word spellings are NOT ids and are never accepted as such.
 * `PERSONA_IDS` is the complete, closed list exposed to models.
 *
 * Groups in the comments:
 *  - whole-vector presets: direct engineering coordinates, `moderate` is the
 *    default and `balanced` the explicit all-zero reference.
 *  - adjective markers: 🟢 lexical marker factor (Goldberg 1990; Digman 1990;
 *    Costa & McCrae 1992), 🟡 up to two weaker literature-plausible links,
 *    🔴 engineering magnitudes. Unsupported dimensions are exactly 0.
 *  - character presets: frozen vectors calibrated offline from adjective
 *    markers and centrality weights. Creative presets, not measurements.
 *    The `label` is display-only and never a lookup id.
 *
 * A model/user can always bypass the table with an explicitly reported vector.
 */
import { personalityOf, normalizeBigFive, type BigFive } from './core/index.js';

export interface PersonaEntry {
  /** The only thing the core consumes. */
  vector: Readonly<BigFive>;
  /** Display label for config_query; absent means the id itself is the label. */
  label?: string;
}

export const PERSONAS: Readonly<Record<string, PersonaEntry>> = Object.freeze({
  // ---- whole-vector presets -------------------------------------------------
  moderate:    { vector: { openness: 0.20, conscientiousness: 0.30, extraversion: 0.15, agreeableness: 0.25, neuroticism: -0.15 } },
  balanced:    { vector: { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: 0 } },
  resilient:   { vector: { openness: 0.30, conscientiousness: 0.70, extraversion: 0.50, agreeableness: 0.40, neuroticism: -0.80 } },
  reactive:    { vector: { openness: 0.20, conscientiousness: -0.40, extraversion: 0.30, agreeableness: -0.30, neuroticism: 0.90 } },
  steady:      { vector: { openness: -0.20, conscientiousness: 0.80, extraversion: 0.10, agreeableness: 0.60, neuroticism: -0.40 } },
  sensitive:   { vector: { openness: 0.80, conscientiousness: -0.20, extraversion: -0.30, agreeableness: 0.70, neuroticism: 0.60 } },

  // ---- adjective markers ---------------------------------------------------
  optimistic:  { vector: { openness: 0, conscientiousness: 0, extraversion: 0.40, agreeableness: 0.20, neuroticism: -0.65 } },
  calm:        { vector: { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: -0.75 } },
  bold:        { vector: { openness: 0, conscientiousness: 0, extraversion: 0.70, agreeableness: -0.25, neuroticism: 0 } },
  gentle:      { vector: { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0.75, neuroticism: -0.20 } },
  curious:     { vector: { openness: 0.75, conscientiousness: 0, extraversion: 0.20, agreeableness: 0, neuroticism: 0 } },
  diligent:    { vector: { openness: 0, conscientiousness: 0.80, extraversion: 0, agreeableness: 0, neuroticism: 0 } },
  sociable:    { vector: { openness: 0, conscientiousness: 0, extraversion: 0.75, agreeableness: 0.20, neuroticism: 0 } },
  withdrawn:   { vector: { openness: 0, conscientiousness: 0, extraversion: -0.75, agreeableness: 0, neuroticism: 0.20 } },
  emotional:   { vector: { openness: 0, conscientiousness: 0, extraversion: -0.20, agreeableness: 0, neuroticism: 0.75 } },
  fiery:       { vector: { openness: 0, conscientiousness: 0, extraversion: 0.20, agreeableness: -0.40, neuroticism: 0.70 } },
  composed:    { vector: { openness: 0, conscientiousness: 0.25, extraversion: 0, agreeableness: 0, neuroticism: -0.70 } },
  adventurous: { vector: { openness: 0.65, conscientiousness: -0.20, extraversion: 0.60, agreeableness: 0, neuroticism: 0 } },

  // ---- character presets (frozen vectors) ----------------------------------
  sherlock:     { label: '福尔摩斯 (Sherlock Holmes)', vector: { openness: 0.25, conscientiousness: 0.1778, extraversion: 0.1, agreeableness: -0.0417, neuroticism: -0.1028 } },
  hermione:     { label: '赫敏 (Hermione Granger)', vector: { openness: 0.2, conscientiousness: 0.32, extraversion: 0.2933, agreeableness: -0.0233, neuroticism: 0 } },
  hamlet:       { label: '哈姆雷特 (Hamlet)', vector: { openness: 0.15, conscientiousness: 0, extraversion: -0.24, agreeableness: 0, neuroticism: 0.2533 } },
  wukong:       { label: '孙悟空 (Sun Wukong)', vector: { openness: 0.2167, conscientiousness: -0.0667, extraversion: 0.5767, agreeableness: -0.1067, neuroticism: 0.14 } },
  daiyu:        { label: '林黛玉 (Lin Daiyu)', vector: { openness: 0.1406, conscientiousness: 0, extraversion: -0.2125, agreeableness: 0.1875, neuroticism: 0.2344 } },
  spiderman:    { label: '蜘蛛侠 (Spider-Man)', vector: { openness: 0, conscientiousness: 0.2133, extraversion: 0.34, agreeableness: 0.2033, neuroticism: -0.0533 } },
  data:         { label: 'Data (Star Trek android)', vector: { openness: 0.15, conscientiousness: 0.2133, extraversion: -0.16, agreeableness: 0, neuroticism: -0.1467 } },
  zelda:        { label: '塞尔达 (Zelda)', vector: { openness: 0.1406, conscientiousness: 0.2781, extraversion: 0.0375, agreeableness: 0.1875, neuroticism: -0.2687 } },
  // Dream of the Red Chamber
  baoyu:        { label: '贾宝玉 (Jia Baoyu)', vector: { openness: 0.1875, conscientiousness: 0, extraversion: 0.1281, agreeableness: 0.225, neuroticism: 0.1844 } },
  baochai:      { label: '薛宝钗 (Xue Baochai)', vector: { openness: 0, conscientiousness: 0.2472, extraversion: 0.0833, agreeableness: 0.1889, neuroticism: -0.3639 } },
  xifeng:       { label: '王熙凤 (Wang Xifeng)', vector: { openness: 0, conscientiousness: 0.25, extraversion: 0.3656, agreeableness: -0.125, neuroticism: 0.175 } },
  // Pride and Prejudice
  elizabeth:    { label: '伊丽莎白 (Elizabeth Bennet)', vector: { openness: 0.2143, conscientiousness: 0.0536, extraversion: 0.4179, agreeableness: -0.0286, neuroticism: -0.15 } },
  darcy:        { label: '达西 (Mr. Darcy)', vector: { openness: 0, conscientiousness: 0.2625, extraversion: -0.2344, agreeableness: 0, neuroticism: -0.2531 } },
  // Les Misérables
  valjean:      { label: '冉阿让 (Jean Valjean)', vector: { openness: 0, conscientiousness: 0.2625, extraversion: 0.1406, agreeableness: 0.2719, neuroticism: -0.2375 } },
  javert:       { label: '沙威 (Inspector Javert)', vector: { openness: 0, conscientiousness: 0.3125, extraversion: -0.0906, agreeableness: -0.1, neuroticism: 0.0375 } },
});

/** The complete closed list of ids, derived from the one table. */
export const PERSONA_IDS: readonly string[] = Object.freeze(Object.keys(PERSONAS));

/** Canonical id shape: one lowercase English word, optional digits/underscores. */
const PERSONA_ID_RE = /^[a-z][a-z0-9_]*$/;

export interface ResolvedPersona {
  /** The ONLY thing the core consumes. */
  vector: BigFive;
  /** Display label for config_query; null for a custom vector with no name. */
  label: string | null;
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
 * Resolve any accepted input through ONE lookup, then a plain vector branch.
 * No category checks and no category-dependent behaviour.
 */
export function resolvePersona(raw: unknown): ResolvedPersona | null {
  if (typeof raw === 'string') {
    const key = raw.trim();
    if (!PERSONA_ID_RE.test(key)) return null;
    const entry = PERSONAS[key];
    if (!entry) return null;
    return { vector: { ...entry.vector }, label: entry.label ?? key };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const vector = asBigFive(raw);
    if (!vector) return null;
    return { vector, label: personaName((raw as Record<string, unknown>).name) };
  }
  return null;
}

/**
 * Whether a personality input is an accepted form. Objects are candidates if
 * they carry at least one finite Big-Five key; config-patch checks completeness
 * and range so it can emit a precise error.
 */
export function isPersonaInput(raw: unknown): boolean {
  if (typeof raw === 'string') {
    const key = raw.trim();
    return PERSONA_ID_RE.test(key) && Object.hasOwn(PERSONAS, key);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const n = normalizeBigFive(raw);
    const present = DIM_KEYS.filter((k) => n[k] !== undefined);
    if (present.length === 0) return false;
    return present.every((k) => typeof n[k] === 'number' && Number.isFinite(n[k]));
  }
  return false;
}
