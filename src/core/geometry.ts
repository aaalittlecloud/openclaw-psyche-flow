/**
 * Affective geometry, two separate structures:
 * 1. Russell circumplex (1980/2003; Barrett & Russell 1998): valence/arousal
 *    plane; Watson & Tellegen 1985 rotate it 45° into PA/NA. The eight anchors
 *    are conventional prototypes (🟡 order, 🔴 numbers), debated in the literature
 *    (Russell 2003; Barrett 2006) and used for read-out only.
 * 2. Plutchik wheel: 45° spacing, cos(Δθ) coupling (🟡 heuristic, not a measured
 *    co-occurrence matrix); opposites suppress, bittersweet needs no special case.
 */
import { num } from './math.js';

/** Plutchik's eight primaries, canonical wheel order (each 45° apart). */
export const EMOTION_IDS = Object.freeze([
  'joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation',
] as const);
export type EmotionId = (typeof EMOTION_IDS)[number];

export const EMOTION_NAMES: Readonly<Record<EmotionId, string>> = Object.freeze({
  joy: 'Joy', trust: 'Trust', fear: 'Fear', surprise: 'Surprise',
  sadness: 'Sadness', disgust: 'Disgust', anger: 'Anger', anticipation: 'Anticipation',
});

export interface AffectPoint {
  /** Russell valence, −1 (unpleasant) .. +1 (pleasant). */
  valence: number;
  /** Russell arousal, −1 (calm/sleepy) .. +1 (excited/tense). */
  arousal: number;
}

/** Conventional circumplex anchors (🟡 order, 🔴 numbers); read-out only, not fitted data. */
export const AFFECT_POSITIONS: Readonly<Record<EmotionId, AffectPoint>> = Object.freeze({
  joy: { valence: 0.80, arousal: 0.55 },
  trust: { valence: 0.65, arousal: 0.05 },
  fear: { valence: -0.65, arousal: 0.85 },
  surprise: { valence: 0.05, arousal: 0.90 },
  sadness: { valence: -0.80, arousal: -0.55 },
  disgust: { valence: -0.70, arousal: 0.05 },
  anger: { valence: -0.70, arousal: 0.75 },
  anticipation: { valence: 0.45, arousal: 0.35 },
});

/** Wheel angle at a canonical index: index × 45°, with index 0 at joy. */
const angleAt = (index: number): number => (index * Math.PI) / 4;

/** Wheel angle for an emotion id. */
export function wheelAngle(id: EmotionId): number {
  return angleAt(EMOTION_IDS.indexOf(id));
}

/** Plutchik opposite = four sectors away (180°). */
export function oppositeOf(id: EmotionId): EmotionId {
  return EMOTION_IDS[(EMOTION_IDS.indexOf(id) + 4) % 8];
}

/**
 * W(i,i)=1; W(i,j)=cos(θ_i−θ_j) scaled by `coupling` ∈ [0,1] (🟡 heuristic).
 * 0 = independent intensities, 1 = full wheel structure; always symmetric.
 */
export function couplingMatrix(coupling: unknown): number[][] {
  const k = num(coupling, 0.6, 0, 1);
  const n = EMOTION_IDS.length;
  const w: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const row: number[] = [];
    for (let j = 0; j < n; j += 1) {
      row.push(i === j ? 1 : k * Math.cos(angleAt(i) - angleAt(j)));
    }
    w.push(row);
  }
  return w;
}

/** Canonical index of an emotion id, or −1 when unknown. */
export function emotionIndex(id: unknown): number {
  return typeof id === 'string' ? EMOTION_IDS.indexOf(id as EmotionId) : -1;
}
