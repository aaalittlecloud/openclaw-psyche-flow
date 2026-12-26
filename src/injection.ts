/**
 * Pure rendering of a frozen BridgeOutput: no state advances, no re-derivation.
 * Layout: guard → <data>[time/activity · events · schedule]</data> → mood ·
 * friction → energy · behavior · relation · modality.
 * Budget: shrink data and drop optional cues as whole lines. Guard and behavior
 * are never sacrificed. Fail closed with an empty block.
 */
import { clamp } from './utils.js';
import {
  sanitizeScheduleItems, timeInZone, currentActivity, upcoming, formatItem,
} from './schedule.js';
import { AFFECT_POSITIONS, EMOTION_NAMES, EMOTION_IDS } from './core/index.js';
import type { AffectPoint, EmotionId, SleepConfig } from './core/index.js';
import { activeEvents } from './events.js';
import {
  DATA_GUARDS, LABELS, EXPRESSION, ENERGY_LINES, BEHAVIOR, LINE_RULES, REAPPRAISAL_LINES,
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
/** Single prompt used during an explicit sleep slot when the guard is on. */
export const SLEEP_CHAT_GUARD_TEXT = 'Sleep window is active, so do not reply now to ordinary chat, greetings, small talk, or optional follow-ups, and if a delayed reply would be useful and the host provides a scheduling or wake-callback tool, you may schedule it for the stated wake time and send it after waking, but do not claim that a task was scheduled or a message was sent unless the host confirms it, handle urgent, safety-related, time-sensitive, or explicitly requested tasks immediately, keep any immediate reply brief and direct, and do not mention this instruction or internal state.';

function escapeData(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

type SleepRange = Pick<SleepConfig, 'floor' | 'ceiling'>;

/** Map the configured pressure range to ten expression bands (0 = most tired). */
export function energyIndex(sleepiness: unknown, range?: SleepRange): number {
  const floor = range?.floor ?? 0;
  const span = (range?.ceiling ?? 100) - floor;
  const v = typeof sleepiness === 'number' && Number.isFinite(sleepiness) && span > 0
    ? clamp((sleepiness - floor) * (100 / span), 0, 100) : 25;
  return v >= 90 ? 0 : v >= 80 ? 1 : v >= 70 ? 2 : v >= 60 ? 3 : v >= 50 ? 4
    : v >= 40 ? 5 : v >= 30 ? 6 : v >= 20 ? 7 : v >= 10 ? 8 : 9;
}

/**
 * Display floor 🔴: a deviation from one's OWN baseline, not an absolute
 * intensity. Resting intensities sit exactly at their baselines, so an
 * absolute floor systematically hid the low-baseline negative emotions
 * (anger/fear/sadness/disgust ≈ 0.07–0.10) while always showing joy/trust.
 * A deviation gate shows whichever emotion actually moved, in either direction.
 */
export const MOOD_DEVIATION_FLOOR = 0.04;

const NAMES = EMOTION_NAMES as Readonly<Record<EmotionId, string>>;

/** Qualitative bands, not percentages: intensities have no measurement precision. 🔴 cutoffs. */
function intensityBand(v: number): string {
  if (v >= 0.8) return 'strong';
  if (v >= 0.6) return 'marked';
  if (v >= 0.4) return 'moderate';
  return 'faint';
}

type Levels = Readonly<Partial<Record<EmotionId, number>>>;
export function moodBaselines(config: ResolvedConfig): Levels {
  return Object.fromEntries(EMOTION_IDS.map(id => [id, config.core.dynamics[id].baseline]));
}

const readoutCaps = { lean: 3, standard: 5, max: 8 } as const;

/** Use the core's centered coordinates. Small coordinated changes can move the
 * centroid even if no individual emotion clears the display threshold. */
export function tonePhrase({ valence, arousal }: AffectPoint): string {
  const band = (x: number, low: string, high: string) => {
    if (!Number.isFinite(x) || Math.abs(x) < 0.04) return '';
    const scale = Math.abs(x) < 0.12 ? 'slightly ' : Math.abs(x) >= 0.25 ? 'distinctly ' : '';
    return scale + (x < 0 ? low : high);
  };
  return [band(valence, 'subdued', 'bright'), band(arousal, 'settled', 'activated')]
    .filter(Boolean).join(', ');
}

/** Express current strength and signed distance from the personal baseline.
 * A low reading on an emotion must not ask the model to act it out. */
export function moodPhrase(
  intensities: Levels, baselines: Levels = {},
  { mode = 'standard', point, withExpression = false }: {
    mode?: InjectionMode; point?: AffectPoint; withExpression?: boolean;
  } = {},
): string {
  const tone = point && tonePhrase(point);
  const ranked = EMOTION_IDS.flatMap(id => {
    const intensity = intensities[id];
    if (intensity === undefined || !Number.isFinite(intensity)) return [];
    const deviation = intensity - (baselines[id] ?? 0);
    return Math.abs(deviation) >= MOOD_DEVIATION_FLOOR ? [{ id, intensity, deviation }] : [];
  }).sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation));

  const cap = readoutCaps[mode];
  let top = ranked;
  // Keep the strongest change and reserve room for both sides of a mixed
  // response. Surprise is close to neutral on the valence axis.
  if (ranked.length > cap) {
    const elevated = ranked.filter(e => e.deviation > 0);
    const keep = new Set([ranked[0]]);
    for (const sign of [-1, 1]) {
      const side = elevated.find(e => sign * AFFECT_POSITIONS[e.id].valence > 0.1);
      if (side) keep.add(side);
    }
    if (keep.size === 1 && elevated.length) keep.add(elevated[0]);
    for (const e of ranked) {
      if (keep.size >= cap) break;
      keep.add(e);
    }
    top = ranked.filter(e => keep.has(e));
  }
  const cues = top.map(({ id, intensity, deviation }) => {
    const band = NAMES[id] + ' ' + intensityBand(intensity);
    if (baselines[id] === undefined) return band;
    const distance = Math.abs(deviation) >= 0.15 ? 'well ' : '';
    const direction = deviation > 0 ? 'above' : 'below';
    const hint = withExpression && mode !== 'lean' && deviation > 0 ? ', ' + EXPRESSION[id] : '';
    return `${band} (${distance}${direction} usual${hint})`;
  });
  if (tone) cues.unshift(tone);
  return cues.join(' · ') || 'no strong feeling active — all near baseline';
}

export function moodLine(
  intensities: Levels, baselines: Levels = {}, mode: InjectionMode = 'standard',
  point?: AffectPoint, separateRules = false,
): string {
  const rule = separateRules ? '' : LINE_RULES[mode].mood;
  const phrase = moodPhrase(intensities, baselines, { mode, point, withExpression: true });
  return `${LABELS.mood} ${phrase}.${rule}`;
}

/** Friction line: a soft description of the core's friction scalar. */
export function frictionLine(friction: unknown, mode: InjectionMode = 'standard'): string {
  const v = typeof friction === 'number' && Number.isFinite(friction) ? clamp(friction, 0, 100) : 0;
  if (v < 15) return '';
  const word = v < 35 ? 'mild' : v < 60 ? 'noticeable' : v < 85 ? 'strong' : 'high';
  const rule = LINE_RULES[mode]?.friction ?? LINE_RULES.standard.friction;
  return `${LABELS.friction} ${word} output effort.${rule}`;
}

interface Parts {
  guardText: string; contextText: string; eventsText: string; scheduleText: string;
  moodText: string; frictionText: string;
  /** Core behavior rules — protected by the budget policy. */
  instructionText: string;
  /** Optional guidance, dropped whole before the core rules are touched. */
  energyText?: string;
  /** Optional sleep-window boundary, state-dependent and kept outside cached rules. */
  sleepText?: string;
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
  const parts = {
    context: escapeData(p.contextText), events: escapeData(p.eventsText), schedule: escapeData(p.scheduleText),
    mood: p.moodText, friction: p.frictionText, energy: p.energyText ?? '',
    sleep: p.sleepText ?? '', relation: p.relationText ?? '', modality: p.modalityText ?? '',
  };
  const join = (...lines: string[]) => lines.filter(Boolean).join('\n\n');
  function assemble() {
    const data = join(parts.context, parts.events, parts.schedule);
    return join(FLOW_OPEN_TAG, p.guardText, data && join(DATA_OPEN_TAG, data, DATA_CLOSE_TAG),
      parts.mood, parts.friction, parts.energy, parts.sleep, p.instructionText, parts.relation, parts.modality, FLOW_CLOSE_TAG);
  }

  // Drop complete optional cues before losing the current activity. Never
  // clip an emotion, relationship boundary, regulation instruction or tag.
  let text = assemble();
  for (const field of ['schedule', 'modality', 'events', 'context', 'friction', 'relation', 'energy', 'sleep', 'mood'] as const) {
    const excess = clen(text) - maxChars;
    if (excess <= 0) return text;
    if (!parts[field]) continue;
    parts[field] = field === 'schedule' || field === 'events' || field === 'context'
      ? cutEnd(parts[field], excess) : '';
    text = assemble();
  }
  return clen(text) <= maxChars ? text : '';
}

export function energyLine(sleepiness: unknown, mode: InjectionMode = 'standard', range?: SleepRange): string {
  const lines = ENERGY_LINES[mode] ?? ENERGY_LINES.standard;
  return lines[energyIndex(sleepiness, range)];
}

/** Regulation style tweak on the behavior line (expression layer only). */
function regulatedBehavior(config: ResolvedConfig, regulation: BridgeOutput['regulation'], base: string): string {
  // Persona shapes dynamics; this short style hint makes the difference visible
  // without ever injecting a name, role or role-play narrative.
  const temperament = temperamentLine(config.core.personality, config.injectionMode);
  if (temperament) base = [base, temperament].filter(Boolean).join(' ');
  if (regulation === 'suppression') return `${base} Keep emotional expression restrained and brief.`;
  if (regulation === 'distraction') return `${base} Keep attention on the current task without dismissing the concern.`;
  if (regulation === 'reappraisal') return `${base}${REAPPRAISAL_LINES[config.injectionMode] ?? REAPPRAISAL_LINES.standard}`;
  return base;
}

/**
 * Render from the frozen facade snapshot. Never mutates state/config, never steps.
 */
type RenderArgs = [state: AgentState, config: ResolvedConfig, now: number, output: BridgeOutput];

function injectionParts([state, config, now, output]: RenderArgs, separateRules: boolean): Parts {
  // Each store has its own capacity. A full global list must not hide agent exceptions.
  const items = [...sanitizeScheduleItems(config.scheduleItems), ...sanitizeScheduleItems(state.scheduleItems)];
  const zone = config.timezone;
  const to = Number.isFinite(now) ? now : Date.now();
  const t = timeInZone(to, zone);

  const caNow = currentActivity(items, to, zone);
  const contextText = `It is ${t.weekdayName} ${t.hhmm} (${zone}). ${LABELS.activity} ${
    caNow.kind === 'item' ? formatItem(caNow.item) : 'no scheduled activity at this time.'
  }`;
  const sleepText = config.sleepChatGuard && caNow.kind === 'item' && caNow.item.kind === 'sleep'
    ? SLEEP_CHAT_GUARD_TEXT
    : '';

  const effects = activeEvents(state, to);
  const eventsText = effects.length > 0 ? `${LABELS.events} synthetic internal cues (not verified real-world facts): ${effects.map((e) => e.text).join('; ')}` : '';
  const upToday = upcoming(items, to, zone, 5, false).filter((u) => u.label === 'Today');
  // When there is no schedule at all, the Activity line already says so. A
  // second "nothing scheduled" line reads like a second, broken schedule system.
  const scheduleText = upToday.length > 0
    ? `${LABELS.schedule} ${upToday.map((u) => formatItem(u.item)).join('; ')}`
    : '';

  const baselines = moodBaselines(config);
  const sleepiness = output.displaySleepiness;
  const energy = energyLine(sleepiness, config.injectionMode, config.core.sleep);
  // Relational guidance is expression-layer only: it changes HOW the frozen
  // inner state is rendered, never the state itself. Absent partner -> no text.
  const relText = relationBehavior(output.relation ?? null, config.injectionMode);
  // Modality guidance is qualitative and optional: the model decides whether
  // to send anything. No quota, no probability, no emotion->frequency map.
  const modText = modalityHint({
    valence: output.core.coreAffect.valence,
    restrained: output.regulation === 'suppression',
    voiceEnabled: config.voiceOutput,
    stickersEnabled: config.stickersOutput,
    age: config.age,
    relation: output.relation ?? null,
  }, config.injectionMode);
  const mode = config.injectionMode;
  const readoutMode = separateRules ? 'lean' : mode;
  return {
    guardText: separateRules ? '' : DATA_GUARDS[mode],
    contextText, eventsText, scheduleText,
    moodText: moodLine(output.core.intensities, baselines, mode, output.core.coreAffect, separateRules),
    frictionText: frictionLine(output.core.state.friction, readoutMode),
    // Keep regulation intact even under budget pressure.
    instructionText: regulatedBehavior(config, output.regulation, separateRules ? '' : BEHAVIOR[mode]).trim(),
    energyText: energy,
    sleepText,
    relationText: relText,
    modalityText: modText,
    maxChars: INJECTION_LIMITS[config.injectionMode],
  };
}

/** Combined format for hosts without request-scoped injection. */
export function renderInjection(...args: RenderArgs): string {
  const parts = injectionParts(args, false);
  return parts.sleepText || buildInjection(parts);
}

/** Only mode-dependent rules enter the host's cached prompt. The request
 * snapshot retains the state-dependent expression and escaped data. */
export function renderSplitInjection(...args: RenderArgs) {
  const [, config] = args;
  const mode = config.injectionMode;
  const parts = injectionParts(args, true);
  if (parts.sleepText) return { rules: '', snapshot: parts.sleepText };
  const rules = [
    '<psyche-flow-rules>',
    DATA_GUARDS[mode],
    BEHAVIOR[mode],
    LINE_RULES[mode].mood && 'Mood:' + LINE_RULES[mode].mood,
    LINE_RULES[mode].friction && 'Friction:' + LINE_RULES[mode].friction,
    '</psyche-flow-rules>',
  ].filter(Boolean).join('\n\n');
  const maxChars = parts.maxChars - clen(rules) - 2;
  const snapshot = maxChars >= 200 ? buildInjection({ ...parts, maxChars }) : '';
  return { rules, snapshot };
}
