/** v4 state factory and sanitizer: `core` + bridge runtime. Total, never mutates. */
import crypto from 'node:crypto';
import { sanitizeInlineText } from './utils.js';
import {
  toCoreState, initialCoreState, sanitizeBridgeRuntime, emptyBridgeRuntime,
} from './bridge/index.js';
import { clamp, coreConfigFor } from './core/index.js';
import { sanitizeScheduleItems, isValidTimezone } from './schedule.js';
import { sanitizeEvents } from './events.js';
import { resolveForAgent, type ResolvedConfig } from './config.js';
import type { AgentState, AgentOverrides, ActiveEffect } from './types.js';

/** Capped FIFO for persisted run-id dedup. */
export const MAX_RECENT_RUNS = 256;

/** Fresh state for a new agent: neutral core, empty bridge runtime, empty bookkeeping. */
function freshCore(config: ResolvedConfig | null | undefined, now: number) {
  const cfg = config?.core ?? coreConfigFor(undefined);
  const core = initialCoreState(cfg, now);
  core.S = clamp(config?.initialSleepiness ?? core.S, cfg.sleep.floor, cfg.sleep.ceiling);
  return core;
}

export function defaultAgentState(agentId: unknown, config?: ResolvedConfig | null, now = Date.now()): AgentState {
  return {
    version: 4,
    agentId: String(agentId ?? ''),
    core: freshCore(config, now),
    bridge: emptyBridgeRuntime(now),
    recentRuns: [],
    activeEffects: [],
    eventLastHit: {},
    eventLastMinute: {},
    scheduleItems: [],
    overrides: {},
  };
}

function sanitizeOverrides(raw: unknown): AgentOverrides {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const o: AgentOverrides = {};
  // Model overrides are validated by the core at resolve time; keep only plain shapes here.
  for (const key of ['personality', 'dynamics', 'affect', 'sleep', 'friction'] as const) {
    if (r[key] !== undefined && r[key] !== null && typeof r[key] === 'object' && !Array.isArray(r[key])) {
      (o as Record<string, unknown>)[key] = structuredClone(r[key]);
    } else if (key === 'personality' && typeof r[key] === 'string') {
      o.personality = r[key];
    }
  }
  if (r.timezone !== undefined && isValidTimezone(r.timezone)) o.timezone = String(r.timezone).trim();
  if (r.age === null) o.age = null;
  else if (r.age !== undefined && Number.isFinite(Number(r.age))) o.age = Math.round(Number(r.age));
  if (typeof r.voiceOutput === 'boolean') o.voiceOutput = r.voiceOutput;
  if (typeof r.stickersOutput === 'boolean') o.stickersOutput = r.stickersOutput;
  if (r.randomEvents !== undefined) o.randomEvents = sanitizeEvents(r.randomEvents);
  if (typeof r.randomEventsEnabled === 'boolean') o.randomEventsEnabled = r.randomEventsEnabled;
  return o;
}

function sanitizeNumberMap(raw: unknown, cap: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= cap) break;
    const key = k.trim();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const n = Number(v);
    if (Number.isFinite(n)) out[key] = n;
  }
  return out;
}

/** Normalize any stored value into a complete v4 AgentState. */
export function sanitizeAgentState(raw: unknown, template?: ResolvedConfig | null): AgentState {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const now = Date.now();
  const overrides = sanitizeOverrides(r.overrides);
  // A default 0..100 pass here would truncate valid custom ranges on every
  // cache write and restart, before the next transition sees the agent config.
  const cfg = template?.core ? resolveForAgent(template, overrides).core : coreConfigFor(undefined);
  const core = toCoreState(r.core, cfg, now);
  const bridge = sanitizeBridgeRuntime(r.bridge ?? r.psycheBridge, now);

  const effects: ActiveEffect[] = [];
  if (Array.isArray(r.activeEffects)) {
    for (const e of r.activeEffects as Array<Record<string, unknown>>) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
      if (effects.length >= 100) break;
      effects.push({
        eventId: typeof e.eventId === 'string' ? e.eventId : (typeof e.id === 'string' ? e.id : ''),
        id: typeof e.id === 'string' ? e.id : crypto.randomUUID(),
        name: sanitizeInlineText(e.name, 50),
        text: sanitizeInlineText(e.text, 200),
        endsAt: Number.isFinite(Number(e.endsAt)) ? Number(e.endsAt) : now,
      });
    }
  }

  const recentRuns: string[] = [];
  if (Array.isArray(r.recentRuns)) {
    for (const v of r.recentRuns) {
      if (typeof v === 'string' && v && !recentRuns.includes(v)) recentRuns.push(v);
      if (recentRuns.length >= MAX_RECENT_RUNS) break;
    }
  }

  return {
    version: 4,
    agentId: typeof r.agentId === 'string' ? r.agentId : '',
    core,
    bridge,
    recentRuns,
    activeEffects: effects,
    eventLastHit: sanitizeNumberMap(r.eventLastHit, 200),
    eventLastMinute: sanitizeNumberMap(r.eventLastMinute, 200),
    scheduleItems: sanitizeScheduleItems(r.scheduleItems),
    overrides,
  };
}

/** Check whether a runId was already handled; does not mutate. */
export function hasRun(state: AgentState, runId: unknown): boolean {
  return typeof runId === 'string' && runId !== '' && state.recentRuns.includes(runId);
}

/** Record a runId, bounded FIFO. Returns a new state. */
export function markRun(state: AgentState, runId: unknown): AgentState {
  if (typeof runId !== 'string' || runId === '' || hasRun(state, runId)) return state;
  const recentRuns = [...state.recentRuns, runId];
  while (recentRuns.length > MAX_RECENT_RUNS) recentRuns.shift();
  return { ...state, recentRuns };
}

export type CoreResetScope = 'core' | 'emotions' | 'sleepiness' | 'friction';

/** Partial resets retain agent overrides and therefore use the effective profile.
 * Boolean scopes are accepted for callers predating the named scopes. */
export function resetCore(
  state: AgentState, config: ResolvedConfig, scope: CoreResetScope | boolean, now = Date.now(),
): AgentState {
  if (scope === 'friction') {
    return { ...state, core: { ...state.core, friction: 0, frictionAt: now } };
  }
  const fresh = freshCore(resolveForAgent(config, state.overrides), now);
  if (scope === 'sleepiness') {
    return { ...state, core: { ...state.core, S: fresh.S, sleepAt: now } };
  }
  // Reset both affect clocks and report history together. Otherwise the
  // first post-reset pulse is discounted and inherits pre-reset drift time.
  const core = scope === 'emotions' || scope === true ? {
    ...state.core, logits: fresh.logits, slow: fresh.slow, drift: 0,
    affectAt: fresh.affectAt, driftAt: fresh.driftAt,
  } : fresh;
  return { ...state, core, bridge: { ...state.bridge, habituation: {} } };
}
