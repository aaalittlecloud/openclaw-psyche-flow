/**
 * Expression-only modality hints: qualitative, never a quota, probability or score.
 * Human design priors (directions only, large individual/cultural variation):
 *  1 Valence → symbols: positive messages reinforce with emoji; sad/angry lean
 *    on direct text (Cheng; Coyle & Carmichael 2019).
 *  2 Relational distance → symbols: close vs distant others reverse the same
 *    correlates (Telematics & Informatics 2023; An et al. 2018).
 *  3 Age → symbol use varies by cohort (An 2018; Zhou 2017).
 *  4 Channel choice is strategic and individual (WhatsApp mode-switch study;
 *    MTI 2020). No source supplies a coefficient or an AI prediction.
 */
import { clamp } from './utils.js';
import type { RelationalExpression } from './bridge/index.js';
import type { InjectionMode } from './config.js';
import { LINE_RULES } from './messages.js';

/** Evidence grade attached to each rule, surfaced for tests and documentation. */
export const MODALITY_EVIDENCE = Object.freeze({
  valence: 'directional: cross-cultural CMC study; Coyle & Carmichael 2019',
  distance: 'directional & correlational (N=444): Telematics Informatics 2023',
  age: 'directional: An et al. 2018; Zhou et al. 2017 (qualitative)',
  capability: 'strategic/individual: WhatsApp mode-switch study; MTI 2020',
});

export interface ModalityContext {
  /** Core valence from the frozen BridgeOutput, in [-1,1]. */
  valence: number;
  /** A current regulation cue can suppress playful style independently of mood. */
  restrained?: boolean;
  /** Capability switches — permission only, never a frequency. */
  voiceEnabled: boolean;
  stickersEnabled: boolean;
  /** Optional individual trait in whole years; null = unknown. */
  age: number | null;
  /** Active partner's expression snapshot, or null. */
  relation: RelationalExpression | null;
}

/**
 * Produce a short, qualitative modality hint, or '' when nothing applies.
 * No counts, no probabilities, no per-message rates — only style guidance.
 */
export function modalityHint(ctx: ModalityContext, mode: InjectionMode = 'standard'): string {
  const parts: string[] = [];
  const v = clamp(ctx.valence, -1, 1);
  const restrained = ctx.restrained || v <= -0.25 || (ctx.relation !== null && (
    ctx.relation.strain >= 0.35 || ctx.relation.trust < 0.35 || ctx.relation.suppression >= 0.35
  ));
  const close = ctx.relation !== null && ctx.relation.closeness >= 0.5;

  // Rule 1 (valence): negative states lean on direct text; positive states can
  // be amplified with a light emoji. Never instruct a frequency.
  if (ctx.stickersEnabled) {
    if (v <= -0.25) {
      parts.push('For low moods, plain words fit better than a cheerful sticker; do not dress a serious feeling in a happy icon.');
    } else if (restrained) {
      parts.push('Prefer clear words over playful symbols.');
    } else if (v >= 0.25) {
      parts.push('A light emoji or sticker can amplify warm, positive messages.');
    }
  }

  // Rule 2 (relational distance): symbols read as more appropriate with close
  // others; with distant others, stay more restrained.
  if (!restrained && ctx.stickersEnabled && ctx.relation !== null) {
    parts.push(close
      ? 'With this close correspondent, expressive stickers or emoji fit naturally.'
      : 'With a more distant correspondent, keep symbols minimal and words clear.');
  }

  // Rule 3 (age): a design prior, stated as a soft preference, never a quota.
  if (!restrained && ctx.age !== null && ctx.stickersEnabled) {
    if (ctx.age < 30) parts.push('A quick, playful emoji or sticker suits a fast, informal reply.');
    else if (ctx.age >= 60) parts.push('Prefer clear words; a simple emoji is fine when it aids clarity.');
  }

  // Rule 4 (capability): voice is a richer channel for conveying genuine tone.
  // We state the affordance, not how often to use it.
  if (ctx.voiceEnabled) {
    parts.push('Voice is available when a message truly benefits from tone of voice; otherwise text is fine.');
  }

  if (parts.length === 0) return '';
  const rule = LINE_RULES[mode]?.modality ?? LINE_RULES.standard.modality;
  if (rule) parts.push(rule.trim());
  return parts.join(' ');
}
