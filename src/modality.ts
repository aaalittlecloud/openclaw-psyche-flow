/**
 * Expression-layer modality guidance — QUALITATIVE, never a numeric quota.
 *
 * This module produces DIRECTIONAL, context-dependent guidance the model applies
 * at its own discretion. It never computes a frequency, probability or score.
 *
 * Evidence (all human samples; used as DESIGN PRIORS, not constants of an AI):
 *  1. Valence -> symbol use. In a Chinese/Spanish cross-cultural study of CMC,
 *     positive messages were routinely reinforced with smiling emojis, while
 *     sad and angry messages were expressed with direct TEXT and non-verbal
 *     signs were reduced (sad text M=.44 vs sad emoji M=.14; anger text M=.36
 *     vs angry emoji M=.18). (Cheng, cross-cultural emoticon/emoji study.)
 *     Positive emoji also raise perceived responsiveness in text messaging
 *     (Coyle & Carmichael 2019, Comput. Hum. Behav. 99:181-189).
 *  2. Relational distance -> symbol use. In a correlational study (N=444),
 *     emoji frequency with CLOSE others (family/friends) tracked younger age,
 *     conscientiousness and a personal-contact motive; with DISTANT others it
 *     tracked older age, lower agreeableness and perceived relational intimacy
 *     — the same variables reverse direction by interlocutor. (Telematics &
 *     Informatics 2023, 102023.) A WeChat study likewise found emoji type is
 *     chosen by relationship (An, Li, Teng & Zhang 2018, iConference 2018,
 *     6,821 messages / 158 participants).
 *  3. Age -> emoji/sticker use. The 26-35 cohort used emoji least; same emoji
 *     carried different sentiment for younger vs older readers (An et al.
 *     2018). Sticker use serves identity and speed; one-click stickers beat
 *     typing in fast chat (Zhou et al. 2017, CHI, "Goodbye Text, Hello Emoji").
 *  4. Modality choice is strategic and individual. A WhatsApp mode-switch
 *     study (74 users, Argentina/Spain) found text/audio/emoji are combined for
 *     strategic, relationship-managing purposes; a motive-based media-choice
 *     study found people pick richer or leaner channels for emotion control and
 *     interaction control, and that "which intention they pursue ... is
 *     individual" (Multimodal Technologies and Interaction 2020, 4(3):53).
 *
 * HONEST BOUNDARY. Every source is correlational or qualitative and reports
 * DIRECTIONS with large individual/cultural variation. None supplies a
 * coefficient, and none licenses a fixed emotion->send-frequency mapping. The
 * rules below are design priors expressed as optional style hints; they are
 * not predictions about this agent's feelings, and the model may ignore them.
 */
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
  /** Capability switches — permission only, never a frequency. */
  voiceEnabled: boolean;
  stickersEnabled: boolean;
  /** Optional individual trait in whole years; null = unknown. */
  age: number | null;
  /** Active partner's expression snapshot, or null. */
  relation: RelationalExpression | null;
}

const clamp = (v: unknown, lo: number, hi: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
};

/**
 * Produce a short, qualitative modality hint, or '' when nothing applies.
 * No counts, no probabilities, no per-message rates — only style guidance.
 */
export function modalityHint(ctx: ModalityContext, mode: InjectionMode = 'standard'): string {
  const parts: string[] = [];
  const v = clamp(ctx.valence, -1, 1);
  const close = ctx.relation !== null && ctx.relation.closeness >= 0.5;

  // Rule 1 (valence): negative states lean on direct text; positive states can
  // be amplified with a light emoji. Never instruct a frequency.
  if (ctx.stickersEnabled) {
    if (v <= -0.25) {
      parts.push('For low moods, plain words fit better than a cheerful sticker; do not dress a serious feeling in a happy icon.');
    } else if (v >= 0.25) {
      parts.push('A light emoji or sticker can amplify warm, positive messages.');
    }
  }

  // Rule 2 (relational distance): symbols read as more appropriate with close
  // others; with distant others, stay more restrained.
  if (ctx.stickersEnabled && ctx.relation !== null) {
    parts.push(close
      ? 'With this close correspondent, expressive stickers or emoji fit naturally.'
      : 'With a more distant correspondent, keep symbols minimal and words clear.');
  }

  // Rule 3 (age): a design prior, stated as a soft preference, never a quota.
  if (ctx.age !== null && ctx.stickersEnabled) {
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
