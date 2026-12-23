/**
 * Relational state as a DESIGN PRIOR from human research. Every source below
 * studies HUMANS; none supports a claim that an AI has attachment or social pain.
 * All effects are expressed through the core's existing affect vocabulary.
 *
 * 1. Model: Fiske 1992 four relational models (communal / authority / equality /
 *    market). Friendly labels are user vocabulary supplying a default only.
 * 2. Orientation: ECR anxiety × avoidance (Brennan, Clark & Shaver 1998), stored
 *    PER PARTNER because attachment representations are relation-specific
 *    (Bartholomew & Horowitz 1991). Scores normalized to 0..1.
 * 3. Closeness: reciprocal disclosure (Altman & Taylor 1973) reinforced by
 *    liking (Collins & Miller 1994); decay is engineering.
 * 4. Support: functional = stress × availability BUFFERING (Cohen & Wills 1985),
 *    structural = small trust MAIN EFFECT. Conflating them is the classic misuse.
 * 5. Threat: conflict/rejection → negative affect, amplified by anxiety
 *    (direction only; Eisenberger 2003 is correlational).
 * 6. Expression: avoidance drives suppression weight (Gross & John 2003; Butler
 *    2003; Vrticka 2012), never an inner-intensity change.
 * 7. Inclusive "we": style for close communal bonds (Fitzsimons & Kay 2004;
 *    Karan 2019), not a causal lever. Linguistic style matching is deliberately
 *    excluded (Niederhoffer & Pennebaker 2002).
 *
 * ALL NUMERIC COEFFICIENTS BELOW ARE 🔴 ENGINEERING CALIBRATIONS.
 */
import { clamp, num, AFFECT_POSITIONS, EMOTION_IDS } from '../core/index.js';
import type { BigFive, EmotionId } from '../core/index.js';
import { evaluate, type Appraisal, type AppraisalRegulation, type Evaluation } from './appraisal.js';

/** Fiske's four elementary forms — the structural type, not a folk label. */
export type RelationalModel = 'communal' | 'authority' | 'equality' | 'market';

/** Explicit relationship evidence can affect both immediate emotion and later responses. */
export type RelationalEventType =
  | 'support'     // functional support  -> buffering interaction (#4)
  | 'presence'    // structural support  -> main effect (#4)
  | 'conflict'    // threat -> negative affect, anxiety gain (#5)
  | 'rejection'   // stronger threat -> negative affect, anxiety gain (#5)
  | 'disclosure'  // reciprocal disclosure -> closeness growth (#3)
  | 'affection'
  | 'breach'        // a concrete broken commitment
  | 'apology'       // acknowledgment of a rupture
  | 'restitution'   // completed corrective action addressing the harm
  | 'followThrough'; // observable fulfillment of a commitment

/** Only the most recent rupture is addressable. No event text or history log. */
export interface RepairState {
  remaining: number; // share of current strain attributable to this rupture
  relief: number;    // strongest response already credited
  restitutionUsed: boolean;
}

/** The two ECR dimensions, normalized to 0..1 (not raw questionnaire scores). */
export interface AttachmentOrientation {
  /** Fear of rejection/abandonment; amplifies threat pulses. */
  anxiety: number;
  /** Fear of dependence/intimacy; drives expression-layer suppression. */
  avoidance: number;
}

/**
 * One partner-specific relational state. Kept in BridgeRuntimeState, so the
 * scientific core has no notion of a person, history or relationship.
 */
export interface RelationalState {
  partnerId: string;
  /** User-facing label (friend / romantic / ...). Free text, bounded below. */
  label: string;
  model: RelationalModel;
  orientation: AttachmentOrientation;
  /** Social-penetration depth, 0..1. */
  closeness: number;
  /** Learned reliability, distinct from the short-lived Plutchik trust pulse. */
  trust: number;
  strain: number;
  apologyUsed: boolean;
  repair?: RepairState;
  /** Anchor for passive change. Only actual contact advances lastContactAt. */
  evolvedAt: number;
  interactions: number;
  createdAt: number;
  lastContactAt: number;
}

/** The partner currently in conversation, resolved by the host or by a tool call. */
export interface RelationalExpression {
  partnerId: string;
  label: string;
  model: RelationalModel;
  closeness: number;
  trust: number;
  strain: number;
  /** Qualitative repair cue while the active rupture still contributes strain. */
  repair?: 'words' | 'action';
  /** Disclosure band derived from effective closeness. */
  disclosure: 'surface' | 'personal' | 'intimate';
  /** Expression-layer suppression weight, 0..1. Never enters core state. */
  suppression: number;
  /** Inclusive "we/us" framing for close communal bonds. Style, not diagnosis. */
  inclusive: boolean;
  /** Fiske-model-derived interaction style. */
  style: 'warm' | 'reciprocal' | 'deferential' | 'transactional';
}

/* ---------------------------------------------------------- tunables (🔴 all engineering) */

/** Max fraction of a turn's negative pulses buffered by functional support. 🔴 */
export const SUPPORT_BUFFER_MAX = 0.6;
/** Half-life of support availability; engineering, not a measured human value. 🔴 */
export const SUPPORT_BUFFER_HALFLIFE_HOURS = 6;
/** Fraction of a support cue that also relaxes an already-formed response. 🔴 */
export const SUPPORT_RECOVERY_FRACTION = 0.4;
/** Nonzero closeness for auto-created partners so the first support event is effective. 🔴 */
export const INITIAL_CLOSENESS = 0.25;
/** Trust impulse from structural support (presence), independent of stress. 🔴 */
export const PRESENCE_TRUST_PULSE = 0.06;
/** Default goal obstruction for conflict without an explicit appraisal. 🔴 */
export const CONFLICT_GOAL_OBSTRUCTION = 0.3;
/** Default goal obstruction for rejection without an explicit appraisal. 🔴 */
export const REJECTION_GOAL_OBSTRUCTION = 0.45;
/** Extra threat reactivity at full attachment anxiety (multiplier gain). 🔴 */
export const ANXIETY_THREAT_GAIN = 0.8;
/** Closeness gained per reciprocal disclosure event. 🔴 */
export const DISCLOSURE_CLOSENESS_GAIN = 0.12;
/** Closeness gained per affection event. 🔴 */
export const AFFECTION_CLOSENESS_GAIN = 0.15;
/** Closeness lost per conflict / rejection event. 🔴 */
export const CONFLICT_CLOSENESS_COST = 0.1;
/** Avoidance's discount on the disclosure band, 0..1. 🔴 */
export const AVOIDANCE_DISCLOSURE_DISCOUNT = 0.75;
/** Inclusive language threshold on the effective closeness score. 🔴 */
export const INCLUSIVE_CLOSENESS = 0.6;
/** Disclosure band cutoffs on the effective closeness score. 🔴 */
export const DISCLOSURE_PERSONAL = 0.35;
export const DISCLOSURE_INTIMATE = 0.7;
/** Maximum number of distinct partners persisted. 🔴 I/O bound. */
export const MAX_PARTNERS = 64;
/** Maximum label length. 🔴 I/O bound. */
export const MAX_LABEL_CHARS = 40;

/** Friendly label -> default Fiske model. Overridable by the caller. */
const LABEL_MODEL: Readonly<Record<string, RelationalModel>> = Object.freeze({
  romantic: 'communal',
  love: 'communal',
  partner: 'communal',
  family: 'communal',
  kin: 'communal',
  friend: 'equality',
  buddy: 'equality',
  colleague: 'equality',
  coworker: 'equality',
  acquaintance: 'market',
  stranger: 'market',
  client: 'market',
  customer: 'market',
  boss: 'authority',
  teacher: 'authority',
  mentor: 'authority',
});

const MODELS: readonly RelationalModel[] = ['communal', 'authority', 'equality', 'market'];
export const RELATION_EVENTS: readonly RelationalEventType[] = [
  'support', 'presence', 'conflict', 'rejection', 'disclosure', 'affection',
  'breach', 'apology', 'restitution', 'followThrough',
];

export function isRelationalModel(v: unknown): v is RelationalModel {
  return typeof v === 'string' && (MODELS as readonly string[]).includes(v);
}

export function isRelationalEvent(v: unknown): v is RelationalEventType {
  return typeof v === 'string' && (RELATION_EVENTS as readonly string[]).includes(v);
}

/** Default Fiske model for a friendly label; unknown labels default to equality. */
export function modelForLabel(label: unknown): RelationalModel {
  const key = typeof label === 'string' ? label.trim().toLowerCase() : '';
  return Object.hasOwn(LABEL_MODEL, key) ? LABEL_MODEL[key] : 'equality';
}

/* ---------------------------------------------------------- sanitization */

function cleanKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const key = raw.trim().slice(0, 80);
  if (!key || Object.hasOwn(Object.prototype, key) || key === 'prototype') return '';
  return key;
}

const APOLOGY_RELIEF = 0.35;
const RESTITUTION_RELIEF = 0.55;

function readRepair(raw: unknown, strain: number): RepairState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const r = raw as Record<string, unknown>;
  return {
    remaining: num(r.remaining, 0, 0, strain),
    relief: num(r.relief, 0, 0, RESTITUTION_RELIEF),
    restitutionUsed: r.restitutionUsed === true,
  };
}

/** Total sanitizer: never throws, never trusts a stored record. */
export function sanitizeRelationalState(raw: unknown, now = Date.now()): RelationalState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const partnerId = sanitizePartnerId(r.partnerId ?? r.id);
  if (!partnerId) return null;
  const label = typeof r.label === 'string' ? r.label.trim().slice(0, MAX_LABEL_CHARS) : '';
  const model = isRelationalModel(r.model) ? r.model : modelForLabel(label);
  const att = (r.orientation && typeof r.orientation === 'object' && !Array.isArray(r.orientation))
    ? r.orientation as Record<string, unknown> : {};
  const createdAt = clamp(num(r.createdAt, now, 0, 1e15), 0, 1e15);
  const lastContactAt = num(r.lastContactAt, createdAt, 0, 1e15);
  const strain = num(r.strain, 0, 0, 1);
  const repair = readRepair(r.repair, strain);
  return {
    partnerId,
    label: label || partnerId,
    model,
    orientation: {
      anxiety: clamp(num(att.anxiety, 0, 0, 1), 0, 1),
      avoidance: clamp(num(att.avoidance, 0, 0, 1), 0, 1),
    },
    closeness: clamp(num(r.closeness, 0, 0, 1), 0, 1),
    trust: num(r.trust ?? 0.5, 0.5, 0, 1),
    strain,
    ...(repair ? { repair } : {}),
    apologyUsed: r.apologyUsed === true,
    evolvedAt: Math.max(lastContactAt, num(r.evolvedAt, lastContactAt, 0, 1e15)),
    interactions: Math.floor(clamp(num(r.interactions, 0, 0, 1e6), 0, 1e6)),
    createdAt,
    lastContactAt,
  };
}

/** Sanitize a persisted partner map into a complete, bounded record. */
export function sanitizeRelations(raw: unknown, now = Date.now()): Record<string, RelationalState> {
  const out: Record<string, RelationalState> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_PARTNERS) break;
    const state = sanitizeRelationalState(value, now);
    if (state) out[state.partnerId] = state;
  }
  return out;
}

/** Public partner-id sanitizer (also used by tools). */
export function sanitizePartnerId(raw: unknown): string {
  return cleanKey(raw);
}

/**
 * Create or update one partner. Only supplied fields change; unsupplied fields
 * are preserved. Returns a NEW map; the input is never mutated.
 */
export function upsertRelation(
  relations: Readonly<Record<string, RelationalState>>,
  patch: Omit<Partial<RelationalState>, 'orientation'> & {
    partnerId: string;
    orientation?: Partial<AttachmentOrientation>;
  },
  now = Date.now(),
): Record<string, RelationalState> {
  const partnerId = sanitizePartnerId(patch.partnerId);
  if (!partnerId) return { ...relations };
  const prev = relations[partnerId];
  const base: RelationalState = prev ? { ...prev, orientation: { ...prev.orientation } } : {
    partnerId,
    label: '',
    model: 'equality',
    orientation: { anxiety: 0, avoidance: 0 },
    closeness: INITIAL_CLOSENESS,
    trust: 0.5, strain: 0, apologyUsed: false, evolvedAt: now,
    interactions: 0,
    createdAt: now,
    lastContactAt: now,
  };
  const label = patch.label !== undefined && typeof patch.label === 'string'
    ? patch.label.trim().slice(0, MAX_LABEL_CHARS) || base.label
    : base.label;
  const model = patch.model !== undefined && isRelationalModel(patch.model) ? patch.model
    : (prev ? base.model : modelForLabel(label));
  const strain = num(patch.strain ?? base.strain, 0, 0, 1);
  const repair = readRepair(patch.repair ?? base.repair, strain);
  const next: RelationalState = {
    ...base,
    label,
    model,
    trust: num(patch.trust ?? base.trust, 0.5, 0, 1),
    strain,
    ...(repair ? { repair } : {}),
    apologyUsed: patch.apologyUsed ?? base.apologyUsed ?? false,
    evolvedAt: patch.evolvedAt ?? base.evolvedAt ?? base.lastContactAt,
    orientation: {
      anxiety: patch.orientation?.anxiety !== undefined
        ? clamp(num(patch.orientation.anxiety, base.orientation.anxiety, 0, 1), 0, 1)
        : base.orientation.anxiety,
      avoidance: patch.orientation?.avoidance !== undefined
        ? clamp(num(patch.orientation.avoidance, base.orientation.avoidance, 0, 1), 0, 1)
        : base.orientation.avoidance,
    },
    closeness: patch.closeness !== undefined
      ? clamp(num(patch.closeness, base.closeness, 0, 1), 0, 1) : base.closeness,
    interactions: patch.interactions !== undefined
      ? Math.floor(clamp(num(patch.interactions, base.interactions, 0, 1e6), 0, 1e6)) : base.interactions,
    createdAt: base.createdAt,
    lastContactAt: patch.lastContactAt !== undefined
      ? clamp(num(patch.lastContactAt, now, 0, 1e15), 0, 1e15) : base.lastContactAt,
  };
  const out = { ...relations };
  out[partnerId] = next;
  return out;
}

/* ---------------------------------------------------------- expression mapping */

const STYLE: Readonly<Record<RelationalModel, RelationalExpression['style']>> = Object.freeze({
  communal: 'warm',
  authority: 'deferential',
  equality: 'reciprocal',
  market: 'transactional',
});

/** Disclosure depth discounted by avoidance (ECR definition); expression read-out only. 🔴 */
export function effectiveCloseness(state: RelationalState): number {
  const safety = Math.min(1, 0.5 + (state.trust ?? 0.5)) * (1 - 0.55 * (state.strain ?? 0));
  return clamp(state.closeness * safety * (1 - AVOIDANCE_DISCLOSURE_DISCOUNT * state.orientation.avoidance), 0, 1);
}

/** Build the frozen expression snapshot for one active partner. */
export function expressionFor(state: RelationalState | undefined): RelationalExpression | null {
  if (!state) return null;
  const eff = effectiveCloseness(state);
  const disclosure: RelationalExpression['disclosure'] = eff >= DISCLOSURE_INTIMATE
    ? 'intimate' : eff >= DISCLOSURE_PERSONAL ? 'personal' : 'surface';
  return Object.freeze({
    partnerId: state.partnerId,
    label: state.label,
    model: state.model,
    closeness: state.closeness,
    trust: state.trust ?? 0.5,
    strain: state.strain ?? 0,
    ...(state.repair && state.repair.remaining >= 0.04 && state.repair.relief > 0
      ? { repair: state.repair.restitutionUsed ? 'action' as const : 'words' as const }
      : {}),
    disclosure,
    suppression: clamp(state.orientation.avoidance, 0, 1),
    inclusive: state.model === 'communal' && eff >= INCLUSIVE_CLOSENESS,
    style: STYLE[state.model],
  });
}

/* ---------------------------------------------------------- relational gate */

/**
 * Minimal structural shape the adapter hands to the relational gate. Keeping it
 * independent of PsycheInput avoids a circular import between the contract and
 * this module; the adapter is the only place that knows the wire format.
 */
export interface RelationalOp {
  op: 'define' | 'event' | 'select' | 'remove';
  partnerId: string;
  label?: string;
  model?: RelationalModel;
  anxiety?: number;
  avoidance?: number;
  eventType?: RelationalEventType;
  intensity?: number;
  appraisal?: Appraisal;
  regulation?: AppraisalRegulation;
}

export interface RelationalGateResult {
  evaluations: Evaluation[];
  /** Relational affect impulses, to be merged into the adapter's pending pool. */
  deltas: Partial<Record<EmotionId, number>>;
  /**
   * Multiplicative keep-factor from support cues IN THIS BATCH only. The
   * adapter combines it with the decayed cross-turn buffer before gating.
   */
  negativeKeep: number;
  /** 1 − negativeKeep: the top-up contributed by this batch's support cues. */
  supportGain: number;
  relations: Record<string, RelationalState>;
  activePartnerId: string | null;
  expression: RelationalExpression | null;
}

const add = (d: Partial<Record<EmotionId, number>>, id: EmotionId, value: number): void => {
  if (!Number.isFinite(value) || value === 0) return;
  const next = clamp(num(d[id], 0, -1, 1) + value, -1, 1);
  if (next !== 0) d[id] = next;
};

/** Is this emotion on the unpleasant side of the conventional circumplex? */
function isNegative(id: EmotionId): boolean {
  return AFFECT_POSITIONS[id].valence < 0;
}

// Engineering timescales, not fitted human half-lives. Only previously
// acquired closeness fades. Silence is never evidence of unreliability.
const DAY = 86_400_000;
export const CONTACT_GRACE_DAYS = 14;
export const CLOSENESS_HALF_LIFE_DAYS = 120;
export const STRAIN_HALF_LIFE_DAYS = 14;

/** Fraction of current trust lost on a breach and of the remaining gap
 * learned on fulfillment. The offline lab uses this exact update too. */
export interface TrustRates {
  breach: number;
  followThrough: number;
}
export const DEFAULT_TRUST_RATES: Readonly<TrustRates> = Object.freeze({
  breach: 0.55, followThrough: 0.15,
});

export function learnTrust(
  prior: number, event: RelationalEventType, evidence: number,
  rates: Readonly<TrustRates> = DEFAULT_TRUST_RATES,
): number {
  if (event === 'breach') return prior * (1 - rates.breach * evidence);
  if (event === 'followThrough') return prior + (1 - prior) * rates.followThrough * evidence;
  if (event === 'support') return prior + (1 - prior) * 0.06 * evidence;
  return prior;
}

export function evolveRelation(r: RelationalState, now: number): RelationalState {
  const start = Math.max(r.lastContactAt, r.evolvedAt ?? r.lastContactAt);
  const end = Math.max(start, now);
  const idle = Math.max(0, end - Math.max(start, r.lastContactAt + CONTACT_GRACE_DAYS * DAY));
  const floor = Math.min(r.closeness, INITIAL_CLOSENESS);
  const decay = 2 ** (-(end - start) / (STRAIN_HALF_LIFE_DAYS * DAY));
  return {
    ...r, evolvedAt: end, trust: r.trust ?? 0.5, apologyUsed: r.apologyUsed ?? false,
    strain: (r.strain ?? 0) * decay,
    ...(r.repair ? { repair: { ...r.repair, remaining: r.repair.remaining * decay } } : {}),
    closeness: floor + (r.closeness - floor) * 2 ** (-idle / (CLOSENESS_HALF_LIFE_DAYS * DAY)),
  };
}

// Coarse priors for legacy events without a supplied appraisal. They describe
// relevance to the agent's goals. A disagreement alone implies no blame.
const THREAT_PRIORS: Partial<Record<RelationalEventType, Appraisal>> = {
  conflict: { relevance: 1, goalImpact: -CONFLICT_GOAL_OBSTRUCTION, certainty: 0.55, control: 0.4, agency: 'unknown', unexpectedness: 0 },
  rejection: { relevance: 1, goalImpact: -REJECTION_GOAL_OBSTRUCTION, certainty: 0.75, control: 0.15, agency: 'unknown', unexpectedness: 0 },
  breach: { relevance: 1, goalImpact: -0.65, certainty: 0.9, control: 0.35, agency: 'other', unexpectedness: 0.3 },
};

/** Pure relational gate; 🔴 coefficients, 🟢 pathways. Events are explicit, never inferred. */
export function gateRelations(
  ops: readonly RelationalOp[],
  relations: Readonly<Record<string, RelationalState>>,
  activePartnerId: string | null,
  now = Date.now(),
  context: { personality?: BigFive; legacy40?: boolean } = {},
): RelationalGateResult {
  let next: Record<string, RelationalState> = {};
  for (const [id, state] of Object.entries(relations)) next[id] = evolveRelation(state, now);
  const evaluations: Evaluation[] = [];
  let active = sanitizePartnerId(activePartnerId) || null;
  let keep = 1;
  const deltas: Partial<Record<EmotionId, number>> = {};

  for (const op of ops) {
    const partnerId = sanitizePartnerId(op.partnerId);
    if (!partnerId) continue;
    if (!next[partnerId] && Object.keys(next).length >= MAX_PARTNERS) continue;
    if (op.op === 'define') {
      next = upsertRelation(next, {
        partnerId,
        label: op.label,
        model: op.model,
        orientation: {
          anxiety: op.anxiety,
          avoidance: op.avoidance,
        },
      }, now);
      active = partnerId;
      continue;
    }
    if (op.op === 'select') {
      if (next[partnerId]) active = partnerId;
      continue;
    }
    if (op.op === 'remove') {
      if (Object.prototype.hasOwnProperty.call(next, partnerId)) {
        const pruned = { ...next };
        delete pruned[partnerId];
        next = pruned;
        if (active === partnerId) active = null;
      }
      continue;
    }

    const event = op.eventType;
    const intensity = num(op.intensity, 1, 0, 1);
    if (!isRelationalEvent(event) || intensity === 0) continue;
    if (!next[partnerId]) {
      next = upsertRelation(next, { partnerId, label: partnerId }, now);
    }
    const cur = next[partnerId];
    let { closeness, trust, strain, apologyUsed, repair } = cur;
    const appraisal = op.appraisal ?? THREAT_PRIORS[event];
    if (appraisal) {
      const history = 1 + 0.3 * strain + 0.3 * Math.max(0, 0.5 - trust);
      const gain = history * (1 + ANXIETY_THREAT_GAIN * cur.orientation.anxiety);
      const evaluation = evaluate(appraisal, intensity, gain, op.appraisal ? 'reported' : 'eventPrior', {
        personality: context.personality, regulation: op.regulation,
      });
      evaluations.push(evaluation);
      for (const id of EMOTION_IDS) add(deltas, id, evaluation.deltas[id] ?? 0);
    }

    // Separate evidence about the partner from personal pleasantness. An
    // adverse outcome attributed to circumstances carries less blame.
    const evidence = op.appraisal
      ? intensity * op.appraisal.relevance * (0.35 + 0.65 * op.appraisal.certainty)
      : intensity;
    const responsibility = op.appraisal?.agency;
    const blame = responsibility === 'self' || responsibility === 'circumstance' ? 0.25 : 1;
    const openness = (1 - strain) * Math.min(1, 0.5 + trust);
    switch (event) {
      case 'support':
        keep *= 1 - SUPPORT_BUFFER_MAX * closeness * openness * evidence;
        trust = learnTrust(trust, event, evidence);
        closeness += (1 - closeness) * 0.04 * openness * evidence;
        break;
      case 'presence':
        if (!appraisal) add(deltas, 'trust', PRESENCE_TRUST_PULSE * intensity);
        break;
      case 'conflict':
      case 'rejection':
      case 'breach': {
        const harm = evidence * blame;
        const added = (1 - strain) * harm * (event === 'breach' ? 0.65 : event === 'rejection' ? 0.45 : 0.25);
        if (harm > 0) {
          apologyUsed = false;
          if (!context.legacy40) repair = { remaining: added, relief: 0, restitutionUsed: false };
        }
        strain += added;
        closeness *= 1 - CONFLICT_CLOSENESS_COST * harm * (event === 'breach' ? 2 : 1);
        // Declining a request or disagreeing is not a broken promise.
        trust = learnTrust(trust, event, harm);
        break;
      }
      case 'disclosure':
      case 'affection': {
        const shared = event === 'disclosure';
        if (!appraisal) {
          add(deltas, 'trust', (shared ? 0.04 : 0.08) * intensity * openness);
          if (!shared) add(deltas, 'joy', 0.05 * intensity * openness);
        }
        const rate = shared ? DISCLOSURE_CLOSENESS_GAIN : AFFECTION_CLOSENESS_GAIN;
        closeness += (1 - closeness) * rate * evidence * openness;
        break;
      }
      case 'apology':
      case 'restitution': {
        const words = event === 'apology';
        if (!strain || !evidence || (words ? apologyUsed : repair?.restitutionUsed)) break;
        if (!repair) {
          // Pre-4.1 snapshots lack an attributable amount. Keep the old apology rule.
          if (words) {
            strain *= 1 - APOLOGY_RELIEF * evidence;
            apologyUsed = true;
          }
          break;
        }
        // Overlap rather than stack (Witvliet et al., 2020). Scale by what
        // survived time and follow-through. Neither response buys reliability.
        const relief = Math.max(repair.relief, (words ? APOLOGY_RELIEF : RESTITUTION_RELIEF) * evidence);
        const released = repair.remaining * (relief - repair.relief) / (1 - repair.relief);
        strain -= released;
        apologyUsed ||= words;
        repair = { remaining: repair.remaining - released, relief, restitutionUsed: repair.restitutionUsed || !words };
        break;
      }
      case 'followThrough':
        trust = learnTrust(trust, event, evidence);
        strain *= 1 - 0.3 * evidence;
        if (repair) repair = { ...repair, remaining: repair.remaining * (1 - 0.3 * evidence) };
        if (!appraisal) add(deltas, 'trust', 0.08 * evidence);
        break;
    }

    next = upsertRelation(next, {
      partnerId, closeness, trust, strain, apologyUsed, repair,
      interactions: cur.interactions + 1,
      lastContactAt: cur.evolvedAt,
    }, now);
    active = partnerId;
  }

  // Multiple support cues compose as independent survival factors.
  keep = clamp(keep, 0, 1);
  // Normalize relational deltas to the core's per-pulse domain.
  for (const id of EMOTION_IDS) {
    if (deltas[id] !== undefined) deltas[id] = clamp(num(deltas[id], 0, -1, 1), -1, 1);
  }
  return Object.freeze({
    deltas,
    evaluations,
    negativeKeep: keep,
    supportGain: 1 - keep,
    relations: next,
    activePartnerId: active,
    expression: expressionFor(active ? next[active] : undefined),
  });
}

/** Apply the support buffer to a turn's negative deltas (stress x support). */
export function applyNegativeBuffer(
  deltas: Partial<Record<EmotionId, number>>,
  negativeKeep: number,
): Partial<Record<EmotionId, number>> {
  if (negativeKeep >= 1 || Object.keys(deltas).length === 0) return deltas;
  const out: Partial<Record<EmotionId, number>> = {};
  for (const id of Object.keys(deltas) as EmotionId[]) {
    const v = num(deltas[id], 0, -1, 1);
    out[id] = isNegative(id) && v > 0 ? v * negativeKeep : v;
  }
  return out;
}
