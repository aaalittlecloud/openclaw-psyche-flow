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
import { validateConfigPatch } from './config-patch.js';
import { PERSONA_IDS } from './persona.js';
import { INJECTION_LIMITS, resolveConfig, resolveForAgent, type ResolvedConfig } from './config.js';
import { defaultAgentState, resetCore } from './state.js';
import {
  cleanDeltas, emptyBridgeRuntime, sanitizePartnerId, isRelationalModel, isRelationalEvent,
  AGENCIES, RELATION_EVENTS, readAppraisal, evolveRelation, MAX_PARTNERS,
} from './bridge/index.js';
import type { PsycheInput } from './bridge/index.js';
import { applyTurn } from './turn.js';
import { ACTIVITY_KINDS } from './bridge/activity.js';
import { TOOL_DESCRIPTIONS } from './messages.js';
import type { Diagnostics } from './diagnostics.js';
import type { TraceStore } from './trace-store.js';
import type { AgentState, AgentOverrides } from './types.js';
import type { AgentStateStore } from './state-store.js';
import { authorizeTool, type AgentContextLike } from './whitelist.js';

const MAX_TOOL_ENTRIES = 50;
export const TOOL_NAMES = {
  schedule: 'psyche_schedule',
  event: 'psyche_event',
  config: 'psyche_config',
  reset: 'psyche_state_reset',
  report: 'psyche_report',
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

  /* ---------------------------- psyche_schedule */
  const scheduleSet: AnyTool = {
    name: TOOL_NAMES.schedule,
    description: TOOL_DESCRIPTIONS.scheduleSet,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['query', 'add', 'update', 'remove'] },
        scope: { type: 'string', enum: ['agent', 'global'] },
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
              emotionDelta: { type: 'object', additionalProperties: false, maxProperties: 3, properties: emotionSchema },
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
        `Voice output: ${cfg.voiceOutput ? 'on' : 'off'}; sticker output: ${cfg.stickersOutput ? 'on' : 'off'}`,
        `Injection mode: ${cfg.injectionMode} (${INJECTION_LIMITS[cfg.injectionMode]} chars)`,
      ];
      const g = getConfig();
      const wl = g.allSessions ? 'all agents' : g.whitelist.length > 0 ? g.whitelist.join(', ') : 'none';
      lines.push(`Plugin whitelist: ${wl} (explicit agent ids; editable only in openclaw.json)`);
      lines.push(`Admission: allSessions=${g.allSessions ? 'on' : 'off'}, trustHostSender=${g.trustHostSender ? 'on' : 'off'}. With trustHostSender on, host-allowlisted senders are admitted automatically and do NOT appear in this list — absent here is expected, not a failure.`);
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
          const agentOnly = ['age', 'voiceOutput', 'stickersOutput'];
          const skipped = agentOnly.filter((k) => { const has = k in filtered; if (has) delete filtered[k]; return has; });
          const updated = Object.keys(filtered);
          if (updated.length > 0) {
            // Re-resolve from a raw view: the resolved core is expanded onto
            // top-level model fields so a partial patch does not reset the model.
            const rawView = {
              ...cfg,
              personality: cfg.core.personality,
              dynamics: cfg.core.dynamics,
              affect: cfg.core.affect,
              sleep: cfg.core.sleep,
              friction: cfg.core.friction,
              age: cfg.ageFromPersona ? undefined : cfg.age,
              ...filtered,
            };
            setConfig(resolveConfig(rawView));
          }
          const skippedNote = skipped.length > 0 ? `; only apply to the current agent (use scope=agent): ${skipped.join(', ')}` : '';
          const ignoredNote = ignored.length > 0 ? `; ignored unknown keys: ${ignored.join(', ')}` : '';
          return ok(`Updated global defaults: ${updated.join(', ') || '(none)'}${skippedNote}${ignoredNote}`);
        }

        return await store.mutate(agentId, (st) => {
          const o: AgentOverrides = { ...st.overrides };
          if ('personality' in filtered) o.personality = filtered.personality;
          if ('timezone' in filtered) o.timezone = String(filtered.timezone).trim();
          if ('age' in filtered) o.age = filtered.age === null ? null : Math.round(Number(filtered.age));
          if ('voiceOutput' in filtered) o.voiceOutput = Boolean(filtered.voiceOutput);
          if ('stickersOutput' in filtered) o.stickersOutput = Boolean(filtered.stickersOutput);
          if ('randomEventsEnabled' in filtered) o.randomEventsEnabled = Boolean(filtered.randomEventsEnabled);
          if ('randomEvents' in filtered) o.randomEvents = filtered.randomEvents as RandomEvent[];
          for (const key of ['dynamics', 'affect', 'sleep', 'friction'] as const) {
            if (key in filtered) (o as Record<string, unknown>)[key] = filtered[key];
          }
          st.overrides = o;
          const ignoredNote = ignored.length > 0 ? `; ignored unknown keys: ${ignored.join(', ')}` : '';
          return ok(`Updated this agent's settings: ${Object.keys(filtered).join(', ')}${ignoredNote}`);
        });
      } catch (error) {
        return fail(`Operation failed: ${errText(error)}`);
      }
    },
  };

  /* ---------------------------- psyche_state_reset */
  const resetScopes = ['all', 'emotions', 'sleepiness', 'irritation', 'schedule', 'events', 'config'];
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
        const { scope = 'all' } = params;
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
          if (scope === 'emotions') st = resetCore(st, cfg, true);
          else if (scope === 'sleepiness') st.core = { ...st.core, S: defaultAgentState(agentId, cfg).core.S, sleepAt: Date.now() };
          else if (scope === 'irritation') st.core = { ...st.core, friction: 0, frictionAt: Date.now() };
          else if (scope === 'schedule') st.scheduleItems = [];
          else if (scope === 'events') { st.activeEffects = []; st.eventLastHit = {}; st.eventLastMinute = {}; }
          else if (scope === 'config') st.overrides = {};
          await store.set(agentId, st);
          if (scope === 'emotions' || scope === 'sleepiness' || scope === 'irritation') {
            deps.traces?.clear(agentId);
          }
          return ok(`Reset this agent's ${scope} to template initial values.`);
        });
      } catch (error) {
        return fail(`Reset failed: ${errText(error)}`);
      }
    },
  };

  /* ---------------------------- report: affect */
  async function reportAffect(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const deltas = cleanDeltas(params.deltas);
    if (Object.keys(deltas).length === 0) return fail('No emotion delta was recorded. Supply at least one known emotion with a non-zero value in -1..1, e.g. { kind: "affect", deltas: { sadness: 0.3 } }. Do not call this tool if your mood did not actually change.');
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      const now = Date.now();
      const outcome = applyTurn(st, getConfig(), now, [
        { kind: 'affectDelta', at: now, deltas, source: 'self' },
      ]);
      // Report the submitted delta directions; display thresholds are not a
      // reliable record of what was applied.
      const applied = Object.entries(deltas)
        .map(([id, value]) => `${EMOTION_NAMES[id as keyof typeof EMOTION_NAMES]} ${value > 0 ? '+' : ''}${value}`)
        .join(', ');
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      return ok(`Recorded your inner state: ${outcome.output.core.applied} emotion(s) changed (${applied}).`);
    });
  }

  /* ---------------------------- report: stress (opt-in allostatic load) */
  async function reportStress(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    if (!getConfig().loadEnabled) return fail('Stress tracking is disabled. Ask the admin to enable loadEnabled in openclaw.json.');
    const level = Number(params.level);
    if (!Number.isFinite(level) || level < 0 || level > 1) {
      return fail('level must be a number in 0..1. Do not report a stressor unless one actually occurred.');
    }
    const clean = Math.round(level * 1000) / 1000;
    if (clean === 0) return fail('level is zero; no stressor to record.');
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      const now = Date.now();
      // No free text is read: no reason field exists in the tool schema.
      const outcome = applyTurn(st, getConfig(), now, [
        { kind: 'stressDose', at: now, level: clean, source: 'self' },
      ]);
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      diagnostics?.noteStressDose(agentId, clean, 'self', now);
      const load = Math.round(Math.max(0, Math.min(1, Number(outcome.state.bridge?.load) || 0)) * 100) / 100;
      return ok(`Recorded a stressor at level ${clean}; cumulative load is now ${load}. This shifts negative baselines slightly over the next days, not this turn's mood.`);
    });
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
        lines.push(`- ${r.partnerId} [${r.label}] model=${r.model} anxiety=${r.orientation.anxiety.toFixed(2)} avoidance=${r.orientation.avoidance.toFixed(2)} closeness=${r.closeness.toFixed(2)} trust=${r.trust.toFixed(2)} strain=${r.strain.toFixed(2)} interactions=${r.interactions}`);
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

    // Every relational write goes through the single facade transition, like
    // affect reports. It never writes core state directly.
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      const known = Object.hasOwn(st.bridge.relations, partnerId);
      if (!known && (action === 'select' || action === 'remove')) return fail('Unknown partnerId.');
      if (!known && Object.keys(st.bridge.relations).length >= MAX_PARTNERS) return fail('Partner limit reached.');
      const now = Date.now();
      const outcome = applyTurn(st, getConfig(), now, [input]);
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      const summary = action === 'define' ? `Defined partner ${partnerId}.`
        : action === 'event' ? `Recorded ${String(params.event)} from ${partnerId}.`
        : action === 'select' ? `Now speaking with ${partnerId}.`
        : `Forgot partner ${partnerId}.`;
      return ok(summary);
    });
  }

  function validIntensity(value: unknown): value is number {
    return typeof value === 'number' && value > 0 && value <= 1;
  }

  async function reportAppraisal(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const appraisal = readAppraisal(params);
    if (!appraisal) return fail('Supply goalImpact (-1..1), relevance, certainty and control (0..1). Optional agency and unexpectedness must be valid.');
    const unrelated = ['deltas', 'action', 'label', 'model', 'anxiety', 'avoidance', 'level', 'strategy', 'strength'];
    if (unrelated.some(key => params[key] !== undefined)) {
      return fail('An appraisal accepts only appraisal dimensions and optionally partnerId, event and intensity.');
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
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      if (input.kind === 'relationEvent' && !Object.hasOwn(st.bridge.relations, input.partnerId)
          && Object.keys(st.bridge.relations).length >= MAX_PARTNERS) return fail('Partner limit reached.');
      const outcome = applyTurn(st, getConfig(), Date.now(), [input]);
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      const social = input.kind === 'relationEvent' ? ' Relationship event included.' : '';
      return ok(`Appraisal recorded. ${outcome.output.core.applied} affect impulse(s) applied.${social} Do not report this event again.`);
    });
  }

  /* ---------------------------- report: regulation */
  async function reportRegulation(agentId: string, params: Record<string, unknown>): Promise<ToolResult> {
    const strategy = String(params.strategy ?? '');
    if (strategy !== 'reappraisal' && strategy !== 'suppression') {
      return fail('strategy must be "reappraisal" or "suppression". Report it only if you actually used the strategy this turn; otherwise do not call this tool.');
    }
    const strength = strategy === 'reappraisal'
      ? Math.max(0, Math.min(1, Number(params.strength ?? 0.5)))
      : undefined;
    const input: PsycheInput = strength === undefined
      ? { kind: 'regulation', strategy }
      : { kind: 'regulation', strategy, strength };
    return store.withAgentLock(agentId, async () => {
      const st = await store.get(agentId);
      const now = Date.now();
      const outcome = applyTurn(st, getConfig(), now, [input]);
      await store.set(agentId, outcome.state);
      deps.traces?.record(agentId, 'report', outcome);
      return ok(strategy === 'reappraisal'
        ? `Recorded reappraisal (strength ${strength}). It gates same-turn affect impulses when present; otherwise it eases the negative response already formed.`
        : 'Recorded expression suppression. Your inner intensity is unchanged.');
    });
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
        strategy: { type: 'string', enum: ['reappraisal', 'suppression'] },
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

  return [scheduleSet, eventSet, configSet, stateReset, report];
}
