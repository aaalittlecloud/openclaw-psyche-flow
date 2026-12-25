/**
 * Model tools: JSON Schema + async execute, never throw. Identity comes from
 * trusted toolContext. Every state write goes through applyTurn() under the
 * per-agent lock; no tool writes core state directly.
 */
import crypto from 'node:crypto';
import { applySchedule, formatScheduleText, validateEntry } from './schedule.js';
import {
  sanitizeEvents, validateEventGroups, validateEventEntry,
  type RandomEvent,
} from './events.js';
import { EMOTION_IDS, EMOTION_NAMES, profileLine } from './core/index.js';
import { patchAgentOverrides, validateConfigPatch } from './config-patch.js';
import { PERSONA_IDS } from './persona.js';
import { INJECTION_LIMITS, resolveForAgent, type ResolvedConfig } from './config.js';
import { defaultAgentState, resetCore } from './state.js';
import {
  cleanDeltas, emptyBridgeRuntime, sanitizePartnerId, isRelationalModel, isRelationalEvent,
  MAX_DIRECT_DELTAS, AGENCIES, RELATION_EVENTS, readAppraisal, evolveRelation, MAX_PARTNERS,
} from './bridge/index.js';
import type { AppraisalRegulation, PsycheInput } from './bridge/index.js';
import { applyTurn, type TurnResult } from './turn.js';
import { ACTIVITY_KINDS } from './bridge/activity.js';
import { PSYCHE_GUIDE, TOOL_DESCRIPTIONS } from './messages.js';
import type { Diagnostics } from './diagnostics.js';
import type { TraceStore } from './trace-store.js';
import type { AgentState } from './types.js';
import type { AgentStateStore } from './state-store.js';
import { authorizeTool, type AgentContextLike } from './whitelist.js';

const MAX_TOOL_ENTRIES = 50;
export const TOOL_NAMES = {
  schedule: 'psyche_schedule',
  event: 'psyche_event',
  config: 'psyche_config',
  reset: 'psyche_state_reset',
  report: 'psyche_report',
  help: 'psyche_help',
} as const;
const NOT_WHITELISTED =
  'You are not on the psyche-flow whitelist. Ask the admin to add you to the whitelist in openclaw.json, or remove the psyche-flow tools from your tool allowlist.';

/** Dependencies for the tool factory. */
export interface ToolDeps {
  traces?: TraceStore;
  store: AgentStateStore;
  getConfig: () => ResolvedConfig;
  setConfig: (next: ResolvedConfig) => void;
  setSchedule: (items: ResolvedConfig['scheduleItems']) => void;
  /** Optional read-only audit sink for stress doses; never affects state. */
  diagnostics?: Diagnostics;
}

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: { ok: boolean; summary: string };
}
type ExecuteFn = (toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<ToolResult>;

export interface AnyTool {
  name: string;
  label?: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: ExecuteFn;
}

const ok = (summary: string): ToolResult => ({ content: [{ type: 'text', text: summary }], details: { ok: true, summary } });
const fail = (summary: string): ToolResult => ({ content: [{ type: 'text', text: summary }], details: { ok: false, summary } });
const errText = (error: unknown): string => (error as Error)?.message ?? String(error);

/* ------------------------------------------------ Event entry validation */

function describeEvent(ev: RandomEvent): string {
  const emo = Object.entries(ev.emotionDelta ?? {})
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] !== 0);
  const delta = emo.length > 0 ? `, delta ${emo.map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(' ')}` : '';
  const sleep = Number(ev.sleepinessDelta) !== 0 ? `, sleepiness ${Number(ev.sleepinessDelta) > 0 ? '+' : ''}${ev.sleepinessDelta}` : '';
  const cool = Number.isFinite(ev.cooldownDays) ? `, cooldown ${ev.cooldownDays}d` : '';
  const group = typeof ev.exclusiveGroup === 'string' && ev.exclusiveGroup !== '' ? `, group ${ev.exclusiveGroup}` : '';
  return `${ev.name} (id ${ev.id}, cron ${ev.cron}, probability ${Math.round(ev.probability * 100)}%, lasts ${ev.durationMinutes} min${delta}${sleep}${cool}${group})`;
}

function parseEntryList(params: Record<string, unknown>): { entries: unknown[]; error?: string } {
  const raw = params.entries;
  if (!Array.isArray(raw) || raw.length === 0) return { entries: [], error: 'entries must be a non-empty array' };
  if (raw.length > MAX_TOOL_ENTRIES) return { entries: [], error: `At most ${MAX_TOOL_ENTRIES} entries per call` };
  return { entries: raw };
}

function validateScheduleEntries(entries: unknown[], action: string, tz: string): { cleaned: Array<Record<string, unknown>>; error?: string } {
  const problems: string[] = [];
  const cleaned: Array<Record<string, unknown>> = [];
  for (const raw of entries) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { problems.push('Entry must be an object'); continue; }
    if (action === 'remove') {
      const id = (raw as Record<string, unknown>).id;
      if (typeof id !== 'string' || id === '') { problems.push('Removing a schedule entry requires an id'); continue; }
      cleaned.push({ id });
      continue;
    }
    const result = validateEntry(raw, action === 'update', { now: Date.now(), timezone: tz });
    if (!result.ok) { problems.push(result.error); continue; }
    cleaned.push(result.entry as unknown as Record<string, unknown>);
  }
  if (problems.length > 0) return { cleaned: [], error: problems.join('; ') };
  if (cleaned.length === 0) return { cleaned: [], error: 'No entries to process' };
  return { cleaned };
}

/* ------------------------------------------------ Tool factory */

export function createTools(deps: ToolDeps, ctx: AgentContextLike): AnyTool[] {
  const { store, getConfig, setConfig, setSchedule, diagnostics } = deps;

  function authorizedAgentId(): string | null {
    const decision = authorizeTool(ctx, getConfig());
    return decision.allowed && decision.agentId ? decision.agentId : null;
  }
  async function agentFor(): Promise<{ state: AgentState; agentId: string } | null> {
    const agentId = authorizedAgentId();
    if (!agentId) return null;
    return { state: await store.get(agentId), agentId };
  }

  const emotionSchema: Record<string, unknown> = Object.fromEntries(
    EMOTION_IDS.map((id) => [id, { type: 'number', minimum: -1, maximum: 1 }]),
  );

  const help: AnyTool = {
    name: TOOL_NAMES.help,
    description: TOOL_DESCRIPTIONS.help,
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', enum: ['overview', 'report', 'schedule', 'config', 'reset', 'boundaries', 'all'] },
      },
      additionalProperties: false,
    },
    async execute(_id, params) {
      const agentId = authorizedAgentId();
      if (!agentId) return fail(NOT_WHITELISTED);
      const topic = typeof params.topic === 'string' ? params.topic : 'overview';
      if (topic === 'all') {
        return ok(Object.entries(PSYCHE_GUIDE).map(([key, text]) => `[${key}]\n${text}`).join('\n\n'));
      }
      if (!Object.hasOwn(PSYCHE_GUIDE, topic)) return fail('topic must be overview, report, schedule, config, reset, boundaries or all.');
      return ok(PSYCHE_GUIDE[topic as keyof typeof PSYCHE_GUIDE]);
    },
  };

  /* ---------------------------- psyche_schedule */
  const scheduleSet: AnyTool = {
    name: TOOL_NAMES.schedule,
    description: TOOL_DESCRIPTIONS.scheduleSet,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['query', 'add', 'update', 'remove'] },
        scope: { type: 'string', enum: ['agent', 'global', 'merged'] },
        range: { type: 'string', enum: ['today', 'tomorrow', 'week', 'all'] },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              weekday: { type: 'integer', minimum: 1, maximum: 7 },
              date: { type: 'string' },
              start: { type: 'string' },
              end: { type: 'string' },
              note: { type: 'string' },
              kind: { type: 'string', enum: [...ACTIVITY_KINDS] },
              intensity: { type: 'number', minimum: 0, maximum: 1 },
            },
            // On add: title/start/end/kind plus exactly one of weekday/date.
            // On update/remove: id only is enough; keep this out of the top-level required.
            anyOf: [
              { required: ['title', 'start', 'end', 'kind'] },
              { required: ['id'] },
            ],
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      try {
        const cfg = getConfig();
        const agentId = authorizedAgentId();
        if (!agentId) return fail(NOT_WHITELISTED);
        const action = String(params.action ?? '');
        if (action === 'query') {
          const agent = await agentFor();
          if (!agent) return fail(NOT_WHITELISTED);
          const range = ['today', 'tomorrow', 'week', 'all'].includes(String(params.range)) ? String(params.range) : 'week';
          const qScope = ['agent', 'global'].includes(String(params.scope)) ? String(params.scope) : 'merged';
          const tz = resolveForAgent(cfg, agent.state.overrides).timezone;
          let items;
          if (qScope === 'global') items = cfg.scheduleItems;
          else if (qScope === 'agent') items = agent.state.scheduleItems;
          else items = [...cfg.scheduleItems, ...agent.state.scheduleItems];
          let summary = formatScheduleText(items, range, Date.now(), tz, true);
          if (summary.trim() === '') summary = 'No schedule entries at the moment.';
          return ok(summary);
        }
        if (action !== 'add' && action !== 'update' && action !== 'remove') return fail('action must be "query", "add", "update" or "remove". Example: { action: "add", entries: [{ title, start, end, kind, weekday }] }. No change was made.');
        const { entries, error } = parseEntryList(params);
        if (error) return fail(error);
        const scope = params.scope === 'global' ? 'global' : 'agent';
        if (scope === 'global') {
          const v = validateScheduleEntries(entries, action, cfg.timezone);
          if (v.error) return fail(v.error);
          const result = applySchedule(cfg.scheduleItems, action, v.cleaned);
          setSchedule(result.items);
          const idNote = result.ids.length > 0 ? `; ids: ${result.ids.join(', ')}` : '';
          return ok(`Wrote the global schedule: ${result.changed} changed${idNote}${result.errors.length > 0 ? `; ${result.errors.join('; ')}` : ''}`);
        }
        return await store.mutate(agentId, (s) => {
          const tz = resolveForAgent(cfg, s.overrides).timezone;
          const v = validateScheduleEntries(entries, action, tz);
          if (v.error) return fail(v.error);
          const result = applySchedule(s.scheduleItems, action, v.cleaned);
          s.scheduleItems = result.items;
          const idNote = result.ids.length > 0 ? `; ids: ${result.ids.join(', ')}` : '';
          return ok(`Wrote this agent's schedule: ${result.changed} changed${idNote}${result.errors.length > 0 ? `; ${result.errors.join('; ')}` : ''}`);
        });
      } catch (error) {
        return fail(`Operation failed: ${errText(error)}`);
      }
    },
  };

  /* ---------------------------- psyche_event */
  const eventSet: AnyTool = {
    name: TOOL_NAMES.event,
    description: TOOL_DESCRIPTIONS.eventSet,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['query', 'add', 'update', 'remove'] },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' }, cron: { type: 'string' },
              probability: { type: 'number', minimum: 0, maximum: 1 },
              cooldownDays: { type: 'number', minimum: 0, maximum: 30 },
              durationMinutes: { type: 'number', minimum: 1, maximum: 1440 },
              exclusiveGroup: { type: 'string' },
              emotionDelta: { type: 'object', additionalProperties: false, maxProperties: MAX_DIRECT_DELTAS, properties: emotionSchema },
              sleepinessDelta: { type: 'number', minimum: -100, maximum: 100 },
            },
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      try {
        const agentId = authorizedAgentId();
        if (!agentId) return fail(NOT_WHITELISTED);
        const action = String(params.action ?? '');
        if (action === 'query') {
          const agent = await agentFor();
          if (!agent) return fail(NOT_WHITELISTED);
          const cfg = resolveForAgent(getConfig(), agent.state.overrides);
          const events = cfg.randomEvents;
          const lines = [`Random events ${cfg.randomEventsEnabled ? 'enabled' : 'disabled'}, ${events.length} total:`];
          for (const ev of events) lines.push(`- ${describeEvent(ev)}`);
          if (events.length === 0) lines.push('(No events yet.)');
          return ok(lines.join('\n'));
        }
        if (action !== 'add' && action !== 'update' && action !== 'remove') return fail('action must be "query", "add", "update" or "remove". Example: { action: "add", entries: [{ name, text, cron, probability }] }. No change was made.');
        const { entries, error } = parseEntryList(params);
        if (error) return fail(error);
        return await store.mutate(agentId, (agent) => {
          const problems: string[] = [];
          const cleaned: Array<Partial<RandomEvent>> = [];
          for (const raw of entries) {
            if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { problems.push('Entry must be an object'); continue; }
            if (action === 'remove') {
              const id = (raw as Record<string, unknown>).id;
              if (typeof id !== 'string' || id === '') { problems.push('Removing an event requires an id'); continue; }
              cleaned.push({ id });
              continue;
            }
            const v = validateEventEntry(raw, action === 'update');
            if (!v.ok) { problems.push(v.error as string); continue; }
            cleaned.push(v.entry as Partial<RandomEvent>);
          }
          if (problems.length > 0) return fail(problems.join('; '));
          if (cleaned.length === 0) return fail('No entries to process');

          const current = agent.overrides.randomEvents ?? getConfig().randomEvents;
          let items = current.slice();
          const done: RandomEvent[] = [];
          let removed = 0;
          for (const entry of cleaned) {
            if (action === 'add') {
              if (items.length >= 50) { problems.push('Event count already at the 50 limit'); continue; }
              const wantedId = entry.id ?? crypto.randomUUID();
              if (items.some((it) => it.id === wantedId)) {
                problems.push(`Event id "${wantedId}" already exists; use action=update or omit id`);
                continue;
              }
              const item = sanitizeEvents([{ ...entry, id: wantedId }])[0];
              if (!item) { problems.push('Event invalid'); continue; }
              items.push(item); done.push(item);
            } else if (action === 'update') {
              const index = items.findIndex((it) => it.id === entry.id);
              if (index === -1) { problems.push(`Event ${entry.id} not found`); continue; }
              const merged = sanitizeEvents([{ ...items[index], ...entry, id: items[index].id }])[0];
              if (!merged) { problems.push(`Event ${entry.id} invalid after merge`); continue; }
              items[index] = merged; done.push(merged);
            } else {
              const before = items.length;
              items = items.filter((it) => it.id !== entry.id);
              if (items.length === before) problems.push(`Event ${entry.id} not found`);
              else removed += 1;
            }
          }
          const group = validateEventGroups(items);
          if (group && group.ok === false) return fail(group.error || 'Random event exclusive group probability sum exceeds 1');
          agent.overrides.randomEvents = items;
          const verb = action === 'add' ? 'Added' : action === 'update' ? 'Updated' : 'Removed';
          const lines: string[] = [];
          if (action === 'remove') lines.push(`${verb} ${removed} event(s)`);
          else if (done.length > 0) lines.push(`${verb} ${done.length} event(s): ${done.map(describeEvent).join('; ')}`);
          for (const p of problems) lines.push(p);
          if (lines.length === 0) lines.push('No changes were made');
          return ok(`Wrote this agent's random events: ${lines.join('; ')}`);
        });
      } catch (error) {
        return fail(`Operation failed: ${errText(error)}`);
      }
    },
  };

  /* ---------------------------- psyche_config */

  /** Read-only view of the effective settings, shared by action=query. */
  async function renderConfigQuery(): Promise<ToolResult> {
    try {
      const agent = await agentFor();
      if (!agent) return fail(NOT_WHITELISTED);
      const cfg = resolveForAgent(getConfig(), agent.state.overrides);
      const core = cfg.core;
      const big = core.personality;
      const allZero = [big.openness, big.conscientiousness, big.extraversion, big.agreeableness, big.neuroticism]
        .every((v) => Math.abs(v) < 1e-9);
      const lines = [
        `Timezone: ${cfg.timezone}`,
        `Persona: ${cfg.personaLabel ? `${cfg.personaLabel} (a preset or reported persona — the vector below is defined, never inferred from the name)` : 'an unnamed Big-Five vector'}.`,
        `Valid persona ids (lowercase English, use exactly ONE; display labels are not ids): ${PERSONA_IDS.join(', ')}.`,
        `${profileLine(big)}${allZero ? ' All zeros = the balanced reference, a valid explicit choice — not an initialization error.' : ''}`,
        `Emotion model: Plutchik 8 independent intensities (${EMOTION_IDS.join(', ')}); each ∈(0,1), coexistence allowed; wheel coupling κ=${core.affect.coupling.toFixed(2)}.`,
        `Affect dynamics: coupling=${core.affect.coupling.toFixed(2)} · fast weight=${core.affect.fastWeight.toFixed(2)} · fast/slow ratio=${core.affect.fastRatio.toFixed(2)}/${core.affect.slowRatio.toFixed(1)} · gain=${core.affect.gain.toFixed(2)} · damp k=${core.affect.dampK.toFixed(2)} · waking drift/h=${core.affect.driftPerHour.toFixed(3)} · sleep recovery half-life=${core.affect.sleepRecoveryHalfLifeHours.toFixed(2)}h · mood recovery=${core.affect.moodRecovery.toFixed(2)} · drift gain=${core.affect.driftGain.toFixed(2)}.`,
        `Emotion baselines/half-lives: ${EMOTION_IDS.map((id) => `${id} b=${core.dynamics[id].baseline.toFixed(3)} h=${core.dynamics[id].halfLifeHours.toFixed(2)}h`).join('; ')}`,
        `Sleep (two-process): tauWake=${core.sleep.tauWake}h · tauSleep=${core.sleep.tauSleep}h · S∈[${core.sleep.floor},${core.sleep.ceiling}] · circadian ±${core.sleep.circadianAmplitude} · alert peak ${core.sleep.alertPeakHour.toFixed(2)}h`,
        `Friction: half-life ${core.friction.halfLifeHours.toFixed(2)}h · saturation ${core.friction.saturationScale}`,
        `Output metering (host): fatigue text ${cfg.outputRates.sleep.textPerChar}/char, voice ${cfg.outputRates.sleep.voicePerChar}/char · friction text ${cfg.outputRates.friction.textPerChar}/char, voice ${cfg.outputRates.friction.voicePerChar}/char`,
        `Age: ${cfg.age === null ? 'unset (optional — no action needed)' : cfg.age + ' years'}${cfg.ageFromPersona ? ' (from persona)' : ''}`,
        `Random events: ${cfg.randomEventsEnabled ? 'on' : 'off'}, ${cfg.randomEvents.length} total`,
        `Voice output: ${cfg.voiceOutput ? 'on' : 'off'}; sticker output: ${cfg.stickersOutput ? 'on' : 'off'}; sleep chat guard: ${cfg.sleepChatGuard ? 'on' : 'off'}`,
        `Injection mode: ${cfg.injectionMode} (${INJECTION_LIMITS[cfg.injectionMode]} chars)`,
      ];
      const g = getConfig();
      lines.push(`Plugin admission: current agent is admitted. allSessions=${g.allSessions ? 'on' : 'off'}, trustHostSender=${g.trustHostSender ? 'on' : 'off'}. The full whitelist is host-admin data and is not shown to the model.`);
      return ok(lines.join('\n'));
    } catch (error) {
      return fail(`Query failed: ${errText(error)}`);
    }
  }

  const configSet: AnyTool = {
    name: TOOL_NAMES.config,
    description: TOOL_DESCRIPTIONS.configSet,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['query', 'set'] },
        scope: { type: 'string', enum: ['agent', 'global'] },
        patch: { type: 'object', additionalProperties: true },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      try {
        const agentId = authorizedAgentId();
        if (!agentId) return fail(NOT_WHITELISTED);
        const action = String(params.action ?? '');
        if (action === 'query') return renderConfigQuery();
        if (action !== 'set') return fail('action must be "query" or "set". Example: { action: "set", patch: { personality: "calm" } }. No change was made.');
        const cfg = getConfig();
        const { filtered, ignored, error } = validateConfigPatch(params.patch, MAX_TOOL_ENTRIES);
        if (error) return fail(error);
        const scope = params.scope === 'global' ? 'global' : 'agent';

        if (scope === 'global') {
          const agentOnly = ['age', 'voiceOutput', 'stickersOutput', 'sleepChatGuard'];
          const skipped = agentOnly.filter((k) => { const has = k in filtered; if (has) delete filtered[k]; return has; });
          const updated = Object.keys(filtered);
          if (updated.length > 0) {
            // Reuse profile resolution so changed personalities derive fresh
            // defaults, and unrelated edits keep the preset id and host rates.
            const next = resolveForAgent(cfg, filtered);
            if (typeof filtered.initialSleepiness === 'number') {
              next.initialSleepiness = Math.round(filtered.initialSleepiness);
            }
            setConfig(next);
          }
          const skippedNote = skipped.length > 0 ? `; only apply to the current agent (use scope=agent): ${skipped.join(', ')}` : '';
          const ignoredNote = ignored.length > 0 ? `; ignored unknown keys: ${ignored.join(', ')}` : '';
          return ok(`Updated global defaults: ${updated.join(', ') || '(none)'}${skippedNote}${ignoredNote}`);
        }

        if ('initialSleepiness' in filtered) {
          return fail('initialSleepiness is a global default. Use scope="global" for this field.');
        }
        if ('sleepChatGuard' in filtered) {
          return fail('sleepChatGuard is a global prompt switch. Use scope="global" to change it.');
        }
        return await store.mutate(agentId, (st) => {
          st.overrides = patchAgentOverrides(st.overrides, filtered);
          const ignoredNote = ignored.length > 0 ? `; ignored unknown keys: ${ignored.join(', ')}` : '';
          return ok(`Updated this agent's settings: ${Object.keys(filtered).join(', ')}${ignoredNote}`);
        });
      } catch (error) {
        return fail(`Operation failed: ${errText(error)}`);
      }
    },
  };

  /* ---------------------------- psyche_state_reset */
  const resetScopes = ['all', 'emotions', 'sleepiness', 'friction', 'irritation', 'schedule', 'events', 'config', 'relations'];
  const stateReset: AnyTool = {
    name: TOOL_NAMES.reset,
    description: TOOL_DESCRIPTIONS.stateReset,
    parameters: {
      type: 'object',
      properties: { scope: { type: 'string', enum: resetScopes } },
      additionalProperties: false,
    },
    async execute(_id, params) {
      try {
        const cfg = getConfig();
        const agentId = authorizedAgentId();
        if (!agentId) return fail(NOT_WHITELISTED);
        const { scope: requested = 'all' } = params;
        const scope = requested === 'irritation' ? 'friction' : requested;
        if (typeof scope !== 'string' || !resetScopes.includes(scope)) {
          return fail(`Unknown reset scope. Choose one of ${resetScopes.join(', ')}. No change was made.`);
        }
        return await store.withAgentLock(agentId, async () => {
          if (scope === 'all') {
            await store.set(agentId, defaultAgentState(agentId, cfg));
            deps.traces?.clear(agentId);
            return ok("Reset this agent's full state to template initial values.");
          }
          let st = await store.get(agentId);
          const resetDynamics = scope === 'emotions' || scope === 'sleepiness' || scope === 'friction';
          if (resetDynamics) st = resetCore(st, cfg, scope);
          else if (scope === 'schedule') st.scheduleItems = [];
          else if (scope === 'events') { st.activeEffects = []; st.eventLastHit = {}; st.eventLastMinute = {}; }
          else if (scope === 'config') st.overrides = {};
          else if (scope === 'relations') st.bridge = { ...st.bridge, relations: {}, activePartnerId: null };
          await store.set(agentId, st);
          if (resetDynamics || scope === 'relations') {
            deps.traces?.clear(agentId);
          }
          return ok(`Reset this agent's ${scope}.`);
        });
      } catch (error) {
        return fail(`Reset failed: ${errText(error)}`);
      }
    },
  };

  /** All five report kinds share one locked read, transition, write and trace.
   * A relationship query is read-only and bypasses this path. */
  function commitReport(
    agentId: string,
    inputFor: (now: number) => PsycheInput,
    describe: (result: TurnResult) => string,
  ): Promise<ToolResult> {
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      const now = Date.now();
      const input = inputFor(now);
      const cfg = getConfig();
      if (input.kind === 'stressDose' && !cfg.loadEnabled) {
        return fail('Stress tracking is disabled. Ask the admin to enable loadEnabled in openclaw.json.');
      }
      if ('partnerId' in input && !Object.hasOwn(st.bridge.relations, input.partnerId)) {
        if (input.kind === 'relationSelect' || input.kind === 'relationRemove') return fail('Unknown partnerId.');
        if (Object.keys(st.bridge.relations).length >= MAX_PARTNERS) return fail('Partner limit reached.');
      }
      const outcome = applyTurn(st, cfg, now, [input]);
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      if (input.kind === 'stressDose') diagnostics?.noteStressDose(agentId, input.level, 'self', now);
      return ok(describe(outcome));
    });
  }

  /* ---------------------------- report: affect */
  async function reportAffect(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const deltas = cleanDeltas(params.deltas);
    if (Object.keys(deltas).length === 0) return fail('No emotion delta was recorded. Supply at least one known emotion with a non-zero value in -1..1, e.g. { kind: "affect", deltas: { sadness: 0.3 } }. Do not call this tool if your mood did not actually change.');
    const submitted = Object.entries(deltas)
      .map(([id, value]) => `${EMOTION_NAMES[id as keyof typeof EMOTION_NAMES]} ${value > 0 ? '+' : ''}${value}`)
      .join(', ');
    return commitReport(agentId,
      (at) => ({ kind: 'affectDelta', at, deltas, source: 'self' }),
      ({ output }) => `Submitted deltas: ${submitted}. Applied ${output.core.applied} affect impulse(s).`,
    );
  }

  /* ---------------------------- report: stress (opt-in allostatic load) */
  async function reportStress(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    if (!getConfig().loadEnabled) return fail('Stress tracking is disabled. Ask the admin to enable loadEnabled in openclaw.json.');
    const level = params.level;
    if (typeof level !== 'number' || !Number.isFinite(level) || level < 0 || level > 1) {
      return fail('level must be a number in 0..1. Do not report a stressor unless one actually occurred.');
    }
    const clean = Math.round(level * 1000) / 1000;
    if (clean === 0) return fail('level is zero; no stressor to record.');
    return commitReport(agentId,
      (at) => ({ kind: 'stressDose', at, level: clean, source: 'self' }),
      ({ state }) => `Recorded a stressor at level ${clean}; cumulative load is now ${state.bridge.load.toFixed(2)}. No direct emotion pulse was added.`,
    );
  }

  /* ---------------------------- report: relation */
  async function reportRelation(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const action = String(params.action ?? '');
    if (action === 'query') {
      const agent = await store.get(agentId);
      const rt = agent.bridge ?? emptyBridgeRuntime();
      const rels = rt.relations ?? {};
      const lines = [`Relations (${Object.keys(rels).length}), active: ${rt.activePartnerId ?? 'none'}:`];
      const now = Date.now();
      for (const stored of Object.values(rels)) {
        const r = evolveRelation(stored, now);
        const repair = r.repair
          ? ` latestRuptureStrain=${r.repair.remaining.toFixed(2)} apologyUsed=${r.apologyUsed} restitutionUsed=${r.repair.restitutionUsed}`
          : '';
        lines.push(`- ${r.partnerId} [${r.label}] model=${r.model} anxiety=${r.orientation.anxiety.toFixed(2)} avoidance=${r.orientation.avoidance.toFixed(2)} closeness=${r.closeness.toFixed(2)} trust=${r.trust.toFixed(2)} strain=${r.strain.toFixed(2)} interactions=${r.interactions}${repair}`);
      }
      if (Object.keys(rels).length === 0) lines.push('(No partners declared yet.)');
      return ok(lines.join('\n'));
    }
    if (!['define', 'event', 'select', 'remove'].includes(action)) {
      return fail('relation action must be "define", "event", "select", "query" or "remove". Use action="query" to list current partners.');
    }
    const partnerId = sanitizePartnerId(params.partnerId);
    if (!partnerId) return fail('A valid partnerId is required (1-80 characters, not a prototype key) for define, event, select and remove. Use action="query" with no partnerId to list partners.');

    let input: PsycheInput;
    if (action === 'define') {
      if (params.model !== undefined && !isRelationalModel(params.model)) return fail('Invalid relationship model.');
      for (const key of ['anxiety', 'avoidance']) {
        if (params[key] !== undefined && !unitInterval(params[key])) return fail(key + ' must be a number in 0..1.');
      }
      input = {
        kind: 'relationDefine', partnerId,
        ...(typeof params.label === 'string' ? { label: params.label } : {}),
        ...(isRelationalModel(params.model) ? { model: params.model } : {}),
        ...(params.anxiety !== undefined ? { anxiety: Number(params.anxiety) } : {}),
        ...(params.avoidance !== undefined ? { avoidance: Number(params.avoidance) } : {}),
      };
    } else if (action === 'event') {
      if (!isRelationalEvent(params.event)) {
        return fail(`event must be one of: ${RELATION_EVENTS.join(', ')}. Report only an event that actually happened.`);
      }
      if (params.intensity !== undefined && !validIntensity(params.intensity)) return fail('intensity must be greater than 0 and at most 1.');
      input = {
        kind: 'relationEvent', partnerId, type: params.event,
        ...(params.intensity !== undefined ? { intensity: Number(params.intensity) } : {}),
      };
    } else if (action === 'select') {
      input = { kind: 'relationSelect', partnerId };
    } else {
      input = { kind: 'relationRemove', partnerId };
    }

    return commitReport(agentId, () => input, () =>
      action === 'define' ? `Defined partner ${partnerId}.`
        : action === 'event' ? `Recorded ${String(params.event)} from ${partnerId}.`
        : action === 'select' ? `Now speaking with ${partnerId}.`
        : `Forgot partner ${partnerId}.`,
    );
  }

  function unitInterval(value: unknown): value is number {
    return typeof value === 'number' && value >= 0 && value <= 1;
  }

  function validIntensity(value: unknown): value is number {
    return unitInterval(value) && value > 0;
  }

  async function reportAppraisal(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const appraisal = readAppraisal(params);
    if (!appraisal) return fail('Supply goalImpact (-1..1), relevance, certainty and control (0..1). Optional agency and unexpectedness must be valid.');
    const unrelated = ['deltas', 'action', 'label', 'model', 'anxiety', 'avoidance', 'level'];
    if (unrelated.some(key => params[key] !== undefined)) {
      return fail('Use appraisal dimensions, optional regulation and optional social event fields only.');
    }
    let regulation: AppraisalRegulation | undefined;
    if (params.strategy !== undefined || params.strength !== undefined) {
      const { strategy, strength = 0.5 } = params;
      if ((strategy !== 'distraction' && strategy !== 'reappraisal') || !unitInterval(strength)
          || appraisal.goalImpact >= 0 || appraisal.relevance === 0) {
        return fail('Pair distraction or reappraisal with a relevant, negative goalImpact. Optional strength must be in 0..1.');
      }
      regulation = { strategy, strength };
    }
    let input: PsycheInput = { kind: 'appraisal', appraisal };
    if (params.event !== undefined || params.partnerId !== undefined || params.intensity !== undefined) {
      const partnerId = sanitizePartnerId(params.partnerId);
      const intensity = params.intensity === undefined ? 1 : params.intensity;
      if (!partnerId || !isRelationalEvent(params.event) || !validIntensity(intensity)) {
        return fail('A social appraisal needs a valid partnerId and event. Optional intensity must be in (0,1].');
      }
      input = { kind: 'relationEvent', partnerId, type: params.event, intensity, appraisal };
    }
    if (regulation) input.regulation = regulation;
    const social = input.kind === 'relationEvent' ? ' Relationship event included.' : '';
    const regulated = regulation ? ` Included ${regulation.strategy} for this event.` : '';
    return commitReport(agentId, () => input, ({ output }) =>
      `Appraisal recorded. ${output.core.applied} affect impulse(s) applied.${social}${regulated} Do not report this event again.`,
    );
  }

  /* ---------------------------- report: regulation */
  async function reportRegulation(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const strategy = String(params.strategy ?? '');
    if (strategy !== 'reappraisal' && strategy !== 'suppression') {
      return fail('Use reappraisal or suppression here. Distraction belongs on the original kind=appraisal report only.');
    }
    if (strategy === 'suppression' && params.strength !== undefined) return fail('Suppression has no strength parameter.');
    const strength = strategy === 'reappraisal' ? (params.strength === undefined ? 0.5 : params.strength) : undefined;
    if (strength !== undefined && !unitInterval(strength)) return fail('strength must be a number in 0..1.');
    const input: PsycheInput = strength === undefined
      ? { kind: 'regulation', strategy }
      : { kind: 'regulation', strategy, strength };
    return commitReport(agentId, () => input, () => strategy === 'reappraisal'
      ? `Recorded reappraisal (strength ${strength}). It eases an already formed negative response.`
      : 'Recorded expression suppression. Your inner intensity is unchanged.',
    );
  }

  /* ---------------------------- psyche_report: one entry for all self-reports */
  const report: AnyTool = {
    name: TOOL_NAMES.report,
    description: TOOL_DESCRIPTIONS.report,
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['appraisal', 'affect', 'stress', 'regulation', 'relation'] },
        goalImpact: { type: 'number', minimum: -1, maximum: 1, description: 'How strongly the event blocks (-) or advances (+) a goal.' },
        relevance: { type: 'number', minimum: 0, maximum: 1, description: 'Importance of that goal in this situation.' },
        certainty: { type: 'number', minimum: 0, maximum: 1, description: 'How settled the outcome is.' },
        control: { type: 'number', minimum: 0, maximum: 1, description: 'How much you can influence the outcome.' },
        agency: { type: 'string', enum: AGENCIES, description: 'Perceived responsibility. Default unknown.' },
        unexpectedness: { type: 'number', minimum: 0, maximum: 1 },
        deltas: { type: 'object', additionalProperties: false, maxProperties: 3, properties: emotionSchema },
        level: { type: 'number', minimum: 0, maximum: 1 },
        strategy: { type: 'string', enum: ['reappraisal', 'distraction', 'suppression'],
          description: 'Negative appraisal: distraction or reappraisal. Separate regulation: later reappraisal or expression suppression.' },
        strength: { type: 'number', minimum: 0, maximum: 1 },
        action: { type: 'string', enum: ['define', 'event', 'select', 'query', 'remove'] },
        partnerId: { type: 'string' },
        label: { type: 'string' },
        model: { type: 'string', enum: ['communal', 'authority', 'equality', 'market'] },
        anxiety: { type: 'number', minimum: 0, maximum: 1 },
        avoidance: { type: 'number', minimum: 0, maximum: 1 },
        event: { type: 'string', enum: RELATION_EVENTS },
        intensity: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      try {
        const agentId = authorizedAgentId();
        if (!agentId) return fail(NOT_WHITELISTED);
        const kind = String(params.kind ?? '');
        if (kind === 'appraisal') return await reportAppraisal(agentId, params);
        if (kind !== 'regulation' && (params.strategy !== undefined || params.strength !== undefined)) {
          return fail('Strategy and strength require kind=appraisal or kind=regulation.');
        }
        if (['goalImpact', 'relevance', 'certainty', 'control', 'agency', 'unexpectedness'].some(key => params[key] !== undefined)) {
          return fail('Use kind="appraisal" for event dimensions. For a social appraisal include partnerId and event without action.');
        }
        if (kind === 'affect') return await reportAffect(agentId, params);
        if (kind === 'stress') return await reportStress(agentId, params);
        if (kind === 'regulation') return await reportRegulation(agentId, params);
        if (kind === 'relation') return await reportRelation(agentId, params);
        return fail('kind must be "appraisal", "affect", "stress", "regulation" or "relation". No change was made.');
      } catch (error) {
        return fail(`Report failed: ${errText(error)}`);
      }
    },
  };

  return [scheduleSet, eventSet, configSet, stateReset, report, help];
}
