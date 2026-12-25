/**
 * Host config resolution: one CoreConfig owns all model parameters; the host
 * owns whitelist, timezone, schedule, events and rendering switches. Stored
 * names are normalized here; the core sanitizes every model value.
 */
import {
  coreConfigFor, mergeCoreConfig,
  type CoreConfig, type IndividualTraits,
} from './core/index.js';
import {
  sanitizeScheduleItems, isValidTimezone, type ScheduleItem,
} from './schedule.js';
import { sanitizeEvents, ensureEventIds, type RandomEvent } from './events.js';
import { deepFreeze, num } from './utils.js';
import { resolveOutputRates } from './output-rates.js';
import { resolvePersona } from './persona.js';
import type { OutputRateSet } from './types.js';

export { DEFAULT_OUTPUT_RATES } from './output-rates.js';

export const MAX_WHITELIST = 10;

export type InjectionMode = 'lean' | 'standard' | 'max';
export const INJECTION_LIMITS: Readonly<Record<InjectionMode, number>> = Object.freeze({
  lean: 1200, standard: 2400, max: 6000,
});

export function parseInjectionMode(v: unknown): InjectionMode {
  return v === 'lean' || v === 'standard' || v === 'max' ? v : 'standard';
}

function systemTimezone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** Daily sleep (23:00–06:00, crossing midnight) and three meals, on all seven weekdays. */
function defaultScheduleItems(): ScheduleItem[] {
  const slots = [
    { key: 'sleep', title: 'Sleep', start: '23:00', end: '06:00', kind: 'sleep' },
    { key: 'breakfast', title: 'Breakfast', start: '07:30', end: '08:00', kind: 'meal' },
    { key: 'lunch', title: 'Lunch', start: '12:00', end: '12:30', kind: 'meal' },
    { key: 'dinner', title: 'Dinner', start: '18:00', end: '18:30', kind: 'meal' },
  ] as const;
  return Array.from({ length: 7 }, (_, i) => i + 1).flatMap((weekday) =>
    slots.map((slot) => ({
      id: `${slot.key}-${weekday}`,
      title: slot.title,
      weekday,
      start: slot.start,
      end: slot.end,
      note: '',
      kind: slot.kind,
    })));
}

export const DEFAULTS = deepFreeze({
  allSessions: false,
  trustHostSender: true,
  whitelist: [] as string[],
  injectionMode: 'standard' as InjectionMode,
  initialSleepiness: 0,
  /** Unset by default: age is an optional individual trait, not a required field. */
  age: null as number | null,
  voiceOutput: false,
  stickersOutput: false,
  /** Prompt-only guard for ordinary chat during an explicit sleep schedule slot. */
  sleepChatGuard: false,
  /** Off by default: opt-in structural host-outcome signals (tool/delivery success/failure). */
  hostSignalsEnabled: false,
  traceEnabled: false,
  /** Off by default: opt-in cumulative allostatic stress load (psyche_report kind=stress). */
  loadEnabled: false,
  randomEventsEnabled: true,
  randomEvents: [
    {
      id: 'good-sleep', name: 'Slept well', text: 'Slept well last night and feel refreshed today.',
      cron: '0 7 * * *', probability: 0.6, cooldownDays: 1, durationMinutes: 1440,
      exclusiveGroup: '', emotionDelta: { joy: 0.15, sadness: -0.15 }, sleepinessDelta: -25,
    },
    {
      id: 'nightmare', name: 'Had a nightmare', text: 'Had a nightmare last night and feel unsettled.',
      cron: '0 3 * * *', probability: 0.4, cooldownDays: 2, durationMinutes: 1440,
      exclusiveGroup: '', emotionDelta: { fear: 0.2, sadness: 0.1 }, sleepinessDelta: 5,
    },
    {
      id: 'small-joy', name: 'A small joy', text: 'Something pleasant happened today.',
      cron: '0 12 * * *', probability: 0.5, cooldownDays: 1, durationMinutes: 1440,
      exclusiveGroup: '', emotionDelta: { joy: 0.2, sadness: -0.2 }, sleepinessDelta: 0,
    },
  ] as RandomEvent[],
  scheduleItems: defaultScheduleItems(),
});

export interface ResolvedConfig {
  allSessions: boolean;
  /** Trust a host-validated external_user senderId as an admission identity. */
  trustHostSender: boolean;
  whitelist: string[];
  timezone: string;
  injectionMode: InjectionMode;
  initialSleepiness: number;
  /** Optional individual trait (whole years, 1..120); null = unknown. Group-level prior. */
  age: number | null;
  /** True when the value came from persona defaults, not explicit config. */
  ageFromPersona: boolean;
  /** Capability switches: whether the model MAY use voice / stickers. No frequency meaning. */
  voiceOutput: boolean;
  stickersOutput: boolean;
  /** When true, the prompt asks for ordinary chat to wait during sleep slots. */
  sleepChatGuard: boolean;
  /** Opt-in: translate host tool/delivery outcome facts into gentle affect signals. */
  hostSignalsEnabled: boolean;
  /** Keep bounded, in-memory transition traces. Admin only. */
  traceEnabled: boolean;
  /** Opt-in: enable stress reports and cumulative allostatic load. */
  loadEnabled: boolean;
  scheduleItems: ScheduleItem[];
  randomEventsEnabled: boolean;
  randomEvents: RandomEvent[];
  /** The ONE scientific configuration object; no parallel model fields. */
  core: CoreConfig;
  /** Display label of the active persona (basic persona / character persona); null for a raw vector. */
  personaLabel: string | null;
  /** Id of the active persona, when selected by id; null for a raw vector. */
  personaId: string | null;
  /** Host-side output metering rates, resolved from `sleep.fatigueRates` / `friction.rates`. */
  outputRates: OutputRateSet;
}

/** Normalize stored host field names into the core's names at the boundary. */
function coreInput(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    personality: raw.personality ?? raw.persona,
    dynamics: raw.dynamics,
    affect: raw.affect ?? raw.affectCfg,
    sleep: raw.sleep ?? raw.sleepinessCfg,
    friction: raw.friction ?? raw.irritationCfg,
  };
}

/** Parse an optional age in whole years 1..120; invalid or absent -> null (unknown). */
function parseAge(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return rounded >= 1 && rounded <= 120 ? rounded : null;
}

export function resolveConfig(raw: unknown): ResolvedConfig {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const rawPersona = r.personality ?? r.persona;
  const persona = resolvePersona(rawPersona);
  const personaId = persona && typeof rawPersona === 'string' ? rawPersona.trim() : null;
  const traits = persona?.traits;
  const individual: IndividualTraits = {
    // Explicit null means "no prior", not "fall back to the persona default".
    age: r.age === undefined ? traits?.age ?? null : parseAge(r.age),
  };
  const ageFromPersona = r.age === undefined && traits?.age != null;
  const base = coreConfigFor(persona ? persona.vector : undefined, individual);
  const input = coreInput(r);
  if (persona) input.personality = persona.vector;
  const core = mergeCoreConfig(base, input, individual);
  const whitelist = Array.isArray(r.whitelist)
    ? [...new Set(r.whitelist
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item !== ''))].slice(0, MAX_WHITELIST)
    : [];
  const randomEvents: RandomEvent[] = Array.isArray(r.randomEvents)
    ? sanitizeEvents(ensureEventIds(r.randomEvents))
    : sanitizeEvents(DEFAULTS.randomEvents);
  return {
    allSessions: typeof r.allSessions === 'boolean' ? r.allSessions : DEFAULTS.allSessions,
    trustHostSender: typeof r.trustHostSender === 'boolean' ? r.trustHostSender : DEFAULTS.trustHostSender,
    whitelist,
    timezone: isValidTimezone(r.timezone) ? String(r.timezone).trim() : systemTimezone(),
    injectionMode: parseInjectionMode(r.injectionMode),
    initialSleepiness: Math.round(num(r.initialSleepiness, DEFAULTS.initialSleepiness, 0, 100)),
    age: individual.age,
    ageFromPersona,
    voiceOutput: typeof r.voiceOutput === 'boolean' ? r.voiceOutput : DEFAULTS.voiceOutput,
    stickersOutput: typeof r.stickersOutput === 'boolean' ? r.stickersOutput : DEFAULTS.stickersOutput,
    sleepChatGuard: typeof r.sleepChatGuard === 'boolean' ? r.sleepChatGuard : DEFAULTS.sleepChatGuard,
    hostSignalsEnabled: typeof r.hostSignalsEnabled === 'boolean' ? r.hostSignalsEnabled : DEFAULTS.hostSignalsEnabled,
    traceEnabled: r.traceEnabled === true,
    loadEnabled: typeof r.loadEnabled === 'boolean' ? r.loadEnabled : DEFAULTS.loadEnabled,
    scheduleItems: Array.isArray(r.scheduleItems)
      ? sanitizeScheduleItems(r.scheduleItems)
      : sanitizeScheduleItems(DEFAULTS.scheduleItems),
    randomEventsEnabled: typeof r.randomEventsEnabled === 'boolean' ? r.randomEventsEnabled : DEFAULTS.randomEventsEnabled,
    randomEvents,
    core,
    personaLabel: persona && persona.label !== null
      ? persona.label
      : (typeof r.personaLabel === 'string' && r.personaLabel.trim() !== '' ? r.personaLabel.trim() : null),
    personaId,
    outputRates: resolveOutputRates(r),
  };
}

/** Merge only keys the agent set; a new persona or covariate re-derives the bundle. */
export function resolveForAgent(global: ResolvedConfig, overrides: unknown): ResolvedConfig {
  const o = (overrides && typeof overrides === 'object' && !Array.isArray(overrides))
    ? overrides as Record<string, unknown> : {};
  const mapped = coreInput(o);
  const sourceKeys: Record<string, readonly string[]> = {
    personality: ['personality', 'persona'],
    dynamics: ['dynamics'],
    affect: ['affect', 'affectCfg'],
    sleep: ['sleep', 'sleepinessCfg'],
    friction: ['friction', 'irritationCfg'],
  };
  const corePatch: Record<string, unknown> = {};
  for (const [target, keys] of Object.entries(sourceKeys)) {
    if (keys.some((k) => o[k] !== undefined)) corePatch[target] = mapped[target];
  }
  const rawPersona = o.personality ?? o.persona;
  const persona = resolvePersona(rawPersona);
  // An explicit vector replaces the entire preset identity, including its id.
  const personaId = persona ? (typeof rawPersona === 'string' ? rawPersona.trim() : null) : global.personaId;
  if (corePatch.personality !== undefined) {
    if (persona) corePatch.personality = persona.vector;
    else delete corePatch.personality;
  }
  const traits = persona?.traits;
  const ageFromTraits = traits?.age != null;
  // Precedence: explicit agent > explicit global > persona default > null.
  const useGlobalAge = o.age === undefined && !global.ageFromPersona;
  const age = o.age !== undefined ? parseAge(o.age)
    : useGlobalAge ? global.age : traits?.age ?? global.age;
  const ageFromPersona = o.age === undefined && !useGlobalAge && (ageFromTraits || global.ageFromPersona);
  const individual: IndividualTraits = { age };
  const traitsChanged = o.age !== undefined;
  const personaChanged = corePatch.personality !== undefined;
  const touched = Object.keys(corePatch).length > 0;
  // Re-derive on persona/covariate change; explicit group overrides still win.
  let core: CoreConfig;
  if (personaChanged || traitsChanged) {
    const vector = personaChanged ? corePatch.personality as CoreConfig['personality'] : global.core.personality;
    const rest = { ...corePatch };
    delete rest.personality;
    const seed = coreConfigFor(vector, individual);
    core = mergeCoreConfig(seed, rest, individual);
  } else {
    core = touched ? mergeCoreConfig(global.core, corePatch) : global.core;
  }
  return {
    ...global,
    core,
    personaLabel: persona ? persona.label : global.personaLabel,
    personaId,
    timezone: typeof o.timezone === 'string' && isValidTimezone(o.timezone) ? o.timezone : global.timezone,
    randomEventsEnabled: typeof o.randomEventsEnabled === 'boolean' ? o.randomEventsEnabled : global.randomEventsEnabled,
    randomEvents: Array.isArray(o.randomEvents) ? sanitizeEvents(ensureEventIds(o.randomEvents)) : global.randomEvents,
    // Global-only fields stay global regardless of overrides.
    allSessions: global.allSessions,
    trustHostSender: global.trustHostSender,
    whitelist: global.whitelist,
    injectionMode: global.injectionMode,
    hostSignalsEnabled: global.hostSignalsEnabled,
    traceEnabled: global.traceEnabled,
    loadEnabled: global.loadEnabled,
    initialSleepiness: global.initialSleepiness,
    age,
    ageFromPersona,
    voiceOutput: typeof o.voiceOutput === 'boolean' ? o.voiceOutput : global.voiceOutput,
    stickersOutput: typeof o.stickersOutput === 'boolean' ? o.stickersOutput : global.stickersOutput,
    sleepChatGuard: global.sleepChatGuard,
    scheduleItems: global.scheduleItems,
    // Resolve rate overrides on top of global rates so partial patches keep siblings.
    outputRates: o.sleep !== undefined || o.friction !== undefined
      ? resolveOutputRates(o, global.outputRates)
      : global.outputRates,
  };
}

