/**
 * Injection block assembly (pure rendering).
 *
 * This module ONLY renders a frozen BridgeOutput produced by the facade's single
 * step(). It never advances state and never re-derives intensity from logits.
 * Intensities, sleepiness and coreAffect are consumed as the core produced them.
 *
 * Layout: <psyche-flow> guard → <data>[time/activity · events · schedule]</data>
 * → mood · friction → energy · behavior · relation · modality → </psyche-flow>.
 *
 * Budget policy (highest priority last): data shrinks schedule→events→context,
 * then the wrapper, then friction→mood→modality→relation→energy drop whole.
 * The trust guard and the core behavior rules are NEVER sacrificed for a
 * number: if even they cannot fit, fail closed with an empty block.
 */
import { clamp } from './utils.js';
import {
  sanitizeScheduleItems, timeInZone, currentActivity, upcoming, formatItem,
} from './schedule.js';
import { EMOTION_NAMES } from './core/index.js';
import type { EmotionId } from './core/index.js';
import { activeEvents } from './events.js';
import {
  DATA_GUARDS, LABELS, ENERGY_LINES, BEHAVIOR, LINE_RULES, REAPPRAISAL_LINES,
  relationBehavior, temperamentLine,
} from './messages.js';
import { INJECTION_LIMITS, type InjectionMode, type ResolvedConfig } from './config.js';
import { modalityHint } from './modality.js';
import type { AgentState } from './types.js';
import type { BridgeOutput } from './bridge/index.js';

const clen = (s: string): number => [...s].length;

export const FLOW_OPEN_TAG = '<psyche-flow>';
export const FLOW_CLOSE_TAG = '</psyche-flow>';
export const DATA_OPEN_TAG = '<data>';
export const DATA_CLOSE_TAG = '</data>';

function escapeData(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Energy line index from displayed sleepiness (0 = most tired). */
export function energyIndex(sleepiness: unknown): number {
  const v = Number.isFinite(sleepiness as number) ? clamp(Number(sleepiness), 0, 100) : 25;
  return v >= 90 ? 0 : v >= 80 ? 1 : v >= 70 ? 2 : v >= 60 ? 3 : v >= 50 ? 4
    : v >= 40 ? 5 : v >= 30 ? 6 : v >= 20 ? 7 : v >= 10 ? 8 : 9;
}

/**
 * Mood display floor on the core's intensity scale. 🔴 engineering: set below
 * the dominant resting baselines (joy/trust/anticipation) so an idle agent still
 * shows its baseline tint instead of "no strong feeling active". Weaker negative
 * baselines stay below the floor; this is a display choice, not a claim that the
 * agent has no negative affect. Band cutoffs remain unchanged.
 */
export const MOOD_DISPLAY_FLOOR = 0.12;

const NAMES = EMOTION_NAMES as Readonly<Record<EmotionId, string>>;

/**
 * Broad bands on the core's intensity scale. An intensity is a model state
 * with no objective measurement behind it: printing "Sadness 60%" implies a
 * precision that does not exist. Qualitative bands preserve the information
 * the model can legitimately use — which feelings dominate, and how strongly —
 * without inventing a measurement claim. 🔴 thresholds are engineering.
 */
function intensityBand(v: number): string {
  if (v >= 0.8) return 'strong';
  if (v >= 0.6) return 'marked';
  if (v >= 0.4) return 'moderate';
  return 'faint';
}

/**
 * Top emotions whose core intensity exceeds the display floor, at most three.
 * Consumes core.intensities directly — no logits, no re-derivation, no percentages.
 */
export function moodPhrase(intensities: Readonly<Partial<Record<EmotionId, number>>>): string {
  const top = (Object.keys(intensities) as EmotionId[])
    .map((id) => ({ id, intensity: Number(intensities[id]) || 0 }))
    .filter((e) => e.intensity >= MOOD_DISPLAY_FLOOR)
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, 3);
  if (top.length === 0) return 'no strong feeling active';
  return top.map((e) => `${NAMES[e.id]} ${intensityBand(e.intensity)}`).join(' · ');
}

export function moodLine(
  intensities: Readonly<Partial<Record<EmotionId, number>>>,
  mode: InjectionMode = 'standard',
): string {
  const rule = LINE_RULES[mode]?.mood ?? LINE_RULES.standard.mood;
  return `${LABELS.mood} ${moodPhrase(intensities)}.${rule}`;
}

/** Friction line: a soft description of the core's friction scalar. */
export function frictionLine(friction: unknown, mode: InjectionMode = 'standard'): string {
  const v = Number.isFinite(friction as number) ? clamp(Number(friction), 0, 100) : 0;
  if (v < 15) return '';
  const word = v < 35 ? 'mild' : v < 60 ? 'noticeable' : v < 85 ? 'strong' : 'high';
  const rule = LINE_RULES[mode]?.friction ?? LINE_RULES.standard.friction;
  return `${LABELS.friction} ${word}.${rule}`;
}

interface Parts {
  guardText: string; contextText: string; eventsText: string; scheduleText: string;
  moodText: string; frictionText: string;
  /** Core behavior rules — protected by the budget policy. */
  instructionText: string;
  /** Optional guidance, dropped whole before the core rules are touched. */
  energyText?: string;
  relationText?: string;
  modalityText?: string;
  maxChars: number;
}

function cutEnd(text: string, amount: number): string {
  const n = clen(text);
  const keep = n - amount;
  if (keep <= 1) return '';
  return keep >= n ? text : [...text].slice(0, keep - 1).join('') + '…';
}

export function buildInjection(p: Parts): string {
  const maxChars = Number.isFinite(p.maxChars) ? clamp(Math.floor(p.maxChars), 200, 6000) : 1200;
  const blocks = [
    FLOW_OPEN_TAG, p.guardText, DATA_OPEN_TAG,
    escapeData(p.contextText), escapeData(p.eventsText), escapeData(p.scheduleText),
    DATA_CLOSE_TAG, p.moodText, p.frictionText,
    p.energyText ?? '', p.instructionText, p.relationText ?? '', p.modalityText ?? '',
    FLOW_CLOSE_TAG,
  ];
  const live = (): string[] => blocks.filter((b) => b !== '');
  const size = (): number => {
    const l = live();
    return l.reduce((n, b) => n + clen(b), 0) + Math.max(0, l.length - 1) * 2;
  };
  // Guard + core behavior rules + wrappers are the irreducible skeleton.
  const core = [0, 1, 10, 13];
  const coreSize = core.reduce((n, i) => n + clen(blocks[i]), 0) + (core.length - 1) * 2;
  if (coreSize > maxChars) return '';
  if (blocks[3] === '' && blocks[4] === '' && blocks[5] === '') { blocks[2] = ''; blocks[6] = ''; }
  // Data is compressed first; then whole optional lines go, in ascending
  // order of behavioral importance. A number never outranks a rule.
  const dataOrder = [5, 4, 3];
  const dropOrder = [8, 7, 12, 11, 9];
  let total = size();
  while (total > maxChars) {
    const cut = dataOrder.find((idx) => blocks[idx] !== '');
    if (cut !== undefined) { blocks[cut] = cutEnd(blocks[cut], total - maxChars); total = size(); continue; }
    if (blocks[2] !== '' || blocks[6] !== '') { blocks[2] = ''; blocks[6] = ''; total = size(); continue; }
    const drop = dropOrder.find((idx) => blocks[idx] !== '');
    if (drop !== undefined) { blocks[drop] = ''; total = size(); continue; }
    return '';
  }
  return live().join('\n\n');
}

export function energyLine(sleepiness: unknown, mode: InjectionMode = 'standard'): string {
  const lines = ENERGY_LINES[mode] ?? ENERGY_LINES.standard;
  return lines[energyIndex(sleepiness)];
}

/** Regulation style tweak on the behavior line (expression layer only). */
function regulatedBehavior(config: ResolvedConfig, regulation: BridgeOutput['regulation']): string {
  let base = BEHAVIOR[config.injectionMode];
  // Persona shapes dynamics; this short style hint makes the difference visible
  // without ever injecting a name, role or role-play narrative.
  const temperament = temperamentLine(config.core.personality, config.injectionMode);
  if (temperament) base = `${base} ${temperament}`;
  if (regulation === 'suppression') return `${base} Keep emotional expression restrained and brief.`;
  if (regulation === 'reappraisal') return `${base}${REAPPRAISAL_LINES[config.injectionMode] ?? REAPPRAISAL_LINES.standard}`;
  return base;
}

/**
 * Render from the frozen facade snapshot. Never mutates state/config, never steps.
 */
export function renderInjection(
  state: AgentState,
  config: ResolvedConfig,
  now: number,
  output: BridgeOutput,
): string {
  const items = sanitizeScheduleItems([...config.scheduleItems, ...state.scheduleItems]);
  const zone = config.timezone;
  const to = Number.isFinite(now) ? now : Date.now();
  const t = timeInZone(to, zone);

  const caNow = currentActivity(items, to, zone);
  const contextText = `It is ${t.weekdayName} ${t.hhmm} (${zone}). ${LABELS.activity} ${
    caNow.kind === 'item' ? formatItem(caNow.item) : 'no scheduled activity at this time.'
  }`;

  const effects = activeEvents(state, to);
  const eventsText = effects.length > 0 ? `${LABELS.events} ${effects.map((e) => e.text).join('; ')}` : '';
  const upToday = upcoming(items, to, zone, 5).filter((u) => u.label === 'Today');
  // When there is no schedule at all, the Activity line already says so. A
  // second "nothing scheduled" line reads like a second, broken schedule system.
  const scheduleText = upToday.length > 0
    ? `${LABELS.schedule} ${upToday.map((u) => formatItem(u.item)).join('; ')}`
    : '';

  const sleepiness = output.displaySleepiness;
  const energy = energyLine(sleepiness, config.injectionMode);
  // Relational guidance is expression-layer only: it changes HOW the frozen
  // inner state is rendered, never the state itself. Absent partner -> no text.
  const relText = relationBehavior(output.relation ?? null, config.injectionMode);
  // Modality guidance is qualitative and optional: the model decides whether
  // to send anything. No quota, no probability, no emotion->frequency map.
  const modText = modalityHint({
    valence: output.core.coreAffect.valence,
    voiceEnabled: config.voiceOutput,
    stickersEnabled: config.stickersOutput,
    age: config.age,
    relation: output.relation ?? null,
  }, config.injectionMode);
  return buildInjection({
    guardText: DATA_GUARDS[config.injectionMode],
    contextText, eventsText, scheduleText,
    moodText: moodLine(output.core.intensities, config.injectionMode),
    frictionText: frictionLine(output.core.state.friction, config.injectionMode),
    // Behavioral rules are protected; the other three lines are optional
    // style guidance and are dropped whole before the rules are touched.
    instructionText: regulatedBehavior(config, output.regulation),
    energyText: energy,
    relationText: relText,
    modalityText: modText,
    maxChars: INJECTION_LIMITS[config.injectionMode],
  });
}
