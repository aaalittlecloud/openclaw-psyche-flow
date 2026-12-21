/**
 * One hardcoded id table, one lookup path; the core sees only the Big Five vector.
 * Character entries may also carry demographic defaults for the host, never
 * injected as a persona or role prompt.
 * Ids are single lowercase English words; labels are display-only, never ids.
 * `PERSONA_IDS` is the closed list exposed to models.
 *
 * Comment groups (no category field or dispatch in code):
 *  - presets: direct coordinates; `moderate` default, `balanced` explicit zero.
 *  - adjective markers: 🟢 lexical factor (Goldberg 1990; Digman 1990; Costa &
 *    McCrae 1992), 🟡 weaker links, 🔴 magnitudes; unset dimensions are 0.
 *  - characters: frozen vectors from offline adjective/centrality calibration,
 *    gain-scaled ×2.5 and clamped — creative presets, not measurements.
 * An explicit five-dimension vector always bypasses the table.
 */
import { personalityOf, normalizeBigFive, type BigFive, type IndividualTraits } from './core/index.js';

/** Optional persona-carried defaults; explicit config always wins over these. */
export type PersonaTraits = Partial<IndividualTraits>;

export interface PersonaEntry {
  /** The only thing the core consumes. */
  vector: Readonly<BigFive>;
  /** Display label for psyche_config action=query; absent means the id itself is the label. */
  label?: string;
  /** Demographic priors implied by a character; never an identity or role prompt. */
  traits?: PersonaTraits;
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
  sherlock:     { traits: { sex: 'male' }, label: 'Sherlock Holmes', vector: { openness: 0.625, conscientiousness: 0.4445, extraversion: 0.25, agreeableness: -0.1043, neuroticism: -0.257 } },
  hermione:     { traits: { sex: 'female' }, label: 'Hermione Granger', vector: { openness: 0.5, conscientiousness: 0.8, extraversion: 0.7332, agreeableness: -0.0583, neuroticism: 0 } },
  hamlet:       { traits: { sex: 'male' }, label: 'Hamlet', vector: { openness: 0.375, conscientiousness: 0, extraversion: -0.6, agreeableness: 0, neuroticism: 0.6333 } },
  wukong:       { traits: { sex: 'male' }, label: 'Sun Wukong (孙悟空)', vector: { openness: 0.5417, conscientiousness: -0.1667, extraversion: 1, agreeableness: -0.2667, neuroticism: 0.35 } },
  daiyu:        { traits: { sex: 'female' }, label: 'Lin Daiyu (林黛玉)', vector: { openness: 0.3515, conscientiousness: 0, extraversion: -0.5313, agreeableness: 0.4688, neuroticism: 0.586 } },
  spiderman:    { traits: { sex: 'male' }, label: 'Spider-Man', vector: { openness: 0, conscientiousness: 0.5333, extraversion: 0.85, agreeableness: 0.5082, neuroticism: -0.1333 } },
  data:         { label: 'Data (Star Trek android)', vector: { openness: 0.375, conscientiousness: 0.5333, extraversion: -0.4, agreeableness: 0, neuroticism: -0.3668 } },
  zelda:        { traits: { sex: 'female' }, label: 'Zelda', vector: { openness: 0.3515, conscientiousness: 0.6953, extraversion: 0.0938, agreeableness: 0.4688, neuroticism: -0.6717 } },
  // Dream of the Red Chamber
  baoyu:        { traits: { sex: 'male' }, label: 'Jia Baoyu (贾宝玉)', vector: { openness: 0.4688, conscientiousness: 0, extraversion: 0.3202, agreeableness: 0.5625, neuroticism: 0.461 } },
  baochai:      { traits: { sex: 'female' }, label: 'Xue Baochai (薛宝钗)', vector: { openness: 0, conscientiousness: 0.618, extraversion: 0.2082, agreeableness: 0.4723, neuroticism: -0.9098 } },
  xifeng:       { traits: { sex: 'female' }, label: 'Wang Xifeng (王熙凤)', vector: { openness: 0, conscientiousness: 0.625, extraversion: 0.914, agreeableness: -0.3125, neuroticism: 0.4375 } },
  // Pride and Prejudice
  elizabeth:    { traits: { sex: 'female' }, label: 'Elizabeth Bennet', vector: { openness: 0.5357, conscientiousness: 0.134, extraversion: 1, agreeableness: -0.0715, neuroticism: -0.375 } },
  darcy:        { traits: { sex: 'male' }, label: 'Mr. Darcy', vector: { openness: 0, conscientiousness: 0.6563, extraversion: -0.586, agreeableness: 0, neuroticism: -0.6327 } },
  // Les Misérables
  valjean:      { traits: { sex: 'male' }, label: 'Jean Valjean', vector: { openness: 0, conscientiousness: 0.6563, extraversion: 0.3515, agreeableness: 0.6797, neuroticism: -0.5938 } },
  javert:       { traits: { sex: 'male' }, label: 'Inspector Javert', vector: { openness: 0, conscientiousness: 0.7813, extraversion: -0.2265, agreeableness: -0.25, neuroticism: 0.0938 } },

  // Chinese literary classics
  caocao:       { traits: { sex: 'male' }, label: 'Cao Cao (曹操)', vector: { openness: 0.625, conscientiousness: 0.25, extraversion: 0.9773, agreeableness: -0.3523, neuroticism: 0.3182 } },
  liubei:       { traits: { sex: 'male' }, label: 'Liu Bei (刘备)', vector: { openness: 0, conscientiousness: 0.4445, extraversion: 0.4375, agreeableness: 0.764, neuroticism: 0.1457 } },
  zhugeliang:   { traits: { sex: 'male' }, label: 'Zhuge Liang (诸葛亮)', vector: { openness: 0.5357, conscientiousness: 0.7203, extraversion: 0.1427, agreeableness: 0, neuroticism: -0.7737 } },
  guanyu:       { traits: { sex: 'male' }, label: 'Guan Yu (关羽)', vector: { openness: 0, conscientiousness: 0.4445, extraversion: 0.7222, agreeableness: -0.1735, neuroticism: 0.4027 } },
  wusong:       { traits: { sex: 'male' }, label: 'Wu Song (武松)', vector: { openness: 0.2868, conscientiousness: -0.0882, extraversion: 1, agreeableness: -0.4265, neuroticism: 0.5148 } },
  luzhishen:    { traits: { sex: 'male' }, label: 'Lu Zhishen (鲁智深)', vector: { openness: 0, conscientiousness: 0, extraversion: 1, agreeableness: -0.033, neuroticism: 0.3815 } },
  tangseng:     { traits: { sex: 'male' }, label: 'Tang Seng (唐僧)', vector: { openness: 0, conscientiousness: 0.5555, extraversion: -0.3125, agreeableness: 0.625, neuroticism: -0.5 } },
  bajie:        { traits: { sex: 'male' }, label: 'Zhu Bajie (猪八戒)', vector: { openness: 0.325, conscientiousness: -0.1, extraversion: 0.8918, agreeableness: -0.0333, neuroticism: 0.85 } },
  guojing:      { traits: { sex: 'male' }, label: 'Guo Jing (郭靖)', vector: { openness: 0, conscientiousness: 0.7303, extraversion: 0.3685, agreeableness: 0.4605, neuroticism: -0.4342 } },
  yangguo:      { traits: { sex: 'male' }, label: 'Yang Guo (杨过)', vector: { openness: 0.4515, conscientiousness: -0.139, extraversion: 0.25, agreeableness: -0.139, neuroticism: 0.632 } },
  aq:           { traits: { sex: 'male' }, label: 'Ah Q (阿Q)', vector: { openness: 0, conscientiousness: 0, extraversion: 0.5769, agreeableness: 0.3846, neuroticism: -0.7788 } },
  xiangzi:      { traits: { sex: 'male' }, label: 'Xiangzi (祥子)', vector: { openness: 0, conscientiousness: 0.8, extraversion: -0.4667, agreeableness: 0.0668, neuroticism: 0.2918 } },
  fanyi:        { traits: { sex: 'female' }, label: 'Fan Yi (繁漪)', vector: { openness: 0, conscientiousness: 0, extraversion: 0.0485, agreeableness: -0.4167, neuroticism: 1 } },
  juehui:       { traits: { sex: 'male' }, label: 'Juehui (觉慧)', vector: { openness: 0.478, conscientiousness: -0.147, extraversion: 1, agreeableness: -0.0955, neuroticism: 0.4412 } },

  // Western literary classics
  jane:         { traits: { sex: 'female' }, label: 'Jane Eyre', vector: { openness: 0, conscientiousness: 0.625, extraversion: -0.4738, agreeableness: 0.3948, neuroticism: 0.0198 } },
  rochester:    { traits: { sex: 'male' }, label: 'Mr. Rochester', vector: { openness: 0, conscientiousness: 0, extraversion: -0.2132, agreeableness: -0.4045, neuroticism: 1 } },
  heathcliff:   { traits: { sex: 'male' }, label: 'Heathcliff', vector: { openness: 0, conscientiousness: 0, extraversion: -0.275, agreeableness: -0.3937, neuroticism: 1 } },
  catherine:    { traits: { sex: 'female' }, label: 'Catherine Earnshaw', vector: { openness: 0.2868, conscientiousness: -0.0882, extraversion: 0.5663, agreeableness: -0.206, neuroticism: 1 } },
  macbeth:      { traits: { sex: 'male' }, label: 'Macbeth', vector: { openness: 0.478, conscientiousness: 0.206, extraversion: 0.147, agreeableness: -0.294, neuroticism: 0.6322 } },
  othello:      { traits: { sex: 'male' }, label: 'Othello', vector: { openness: 0, conscientiousness: 0, extraversion: 0.4852, agreeableness: -0.0882, neuroticism: 0.875 } },
  romeo:        { traits: { sex: 'male' }, label: 'Romeo', vector: { openness: 0.4063, conscientiousness: -0.125, extraversion: 0.539, agreeableness: 0.4453, neuroticism: 0.6092 } },
  juliet:       { traits: { sex: 'female' }, label: 'Juliet', vector: { openness: 0.2868, conscientiousness: -0.0882, extraversion: 0.603, agreeableness: 0.147, neuroticism: 0.5735 } },
  donquixote:   { traits: { sex: 'male' }, label: 'Don Quixote', vector: { openness: 0.908, conscientiousness: -0.158, extraversion: 1, agreeableness: 0, neuroticism: -0.4278 } },
  sancho:       { traits: { sex: 'male' }, label: 'Sancho Panza', vector: { openness: 0.3047, conscientiousness: -0.0938, extraversion: 1, agreeableness: 0.75, neuroticism: -0.5313 } },
  raskolnikov:  { traits: { sex: 'male' }, label: 'Raskolnikov', vector: { openness: 0.4167, conscientiousness: 0, extraversion: -0.5695, agreeableness: -0.1667, neuroticism: 0.9792 } },
  anna:         { traits: { sex: 'female' }, label: 'Anna Karenina', vector: { openness: 0.3823, conscientiousness: -0.1178, extraversion: 0.5883, agreeableness: 0.1837, neuroticism: 0.5735 } },
  scarlett:     { traits: { sex: 'female' }, label: "Scarlett O'Hara", vector: { openness: 0, conscientiousness: 0.4, extraversion: 1, agreeableness: -0.1063, neuroticism: 0.0187 } },
  gatsby:       { traits: { sex: 'male' }, label: 'Jay Gatsby', vector: { openness: 0.361, conscientiousness: -0.111, extraversion: 0.5555, agreeableness: 0.5833, neuroticism: -0.236 } },
  winston:      { traits: { sex: 'male' }, label: 'Winston Smith', vector: { openness: 0.625, conscientiousness: 0.125, extraversion: -0.4333, agreeableness: 0, neuroticism: 0.1583 } },
  quasimodo:    { traits: { sex: 'male' }, label: 'Quasimodo', vector: { openness: 0, conscientiousness: 0.4445, extraversion: -0.6042, agreeableness: 0.625, neuroticism: 0.2848 } },
});

/** The complete closed list of ids, derived from the one table. */
export const PERSONA_IDS: readonly string[] = Object.freeze(Object.keys(PERSONAS));

/** Canonical id shape: one lowercase English word, optional digits/underscores. */
const PERSONA_ID_RE = /^[a-z][a-z0-9_]*$/;

export interface ResolvedPersona {
  /** The ONLY thing the core consumes. */
  vector: BigFive;
  /** Display label for psyche_config action=query; null for a custom vector with no name. */
  label: string | null;
  /** Persona-carried demographic defaults; absent for custom vectors. */
  traits?: PersonaTraits;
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
    return {
      vector: { ...entry.vector },
      label: entry.label ?? key,
      ...(entry.traits ? { traits: { ...entry.traits } } : {}),
    };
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
