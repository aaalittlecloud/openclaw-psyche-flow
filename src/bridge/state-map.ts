/**
 * PsycheFlow bridge — persisted host state <-> core state + bridge runtime.
 * Stored state is normalized by the core sanitizer at load.
 */
import {
  sanitizeState, initialState, coreConfigFor,
  type CoreState, type CoreConfig,
} from '../core/index.js';
import { sanitizeRelations, sanitizePartnerId } from './relation.js';
import { MAX_PHASE_OFFSET_HOURS, type BridgeRuntimeState, type HabituationRecord } from './types.js';

/** A cue ledger entry is only useful for one day (see facade's cueDue window). */
const CUE_TTL_MS = 86_400_000;
/** Bound the ledger so churning schedule ids cannot grow it without limit. */
const MAX_CUE_ENTRIES = 64;
/** Cap on cumulative allostatic load; mirrors supportBuffer's bounded-scalar shape. 🔴 */
export const MAX_LOAD = 1;

/** Fresh bridge runtime: no history, no partners, no cue ledger, no support, no load. */
export function emptyBridgeRuntime(now = Date.now()): BridgeRuntimeState {
  return {
    version: 4, load: 0, loadAt: now,
    phaseOffset: 0, phaseAt: now, habituation: {}, relations: {},
    activePartnerId: null, cueAt: {}, supportBuffer: 0, supportAt: now,
  };
}

/** Sanitize a stored bridge runtime; total, never throws. */
export function sanitizeBridgeRuntime(raw: unknown): BridgeRuntimeState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyBridgeRuntime();
  const r = raw as Record<string, unknown>;
  const now = Date.now();
  const phase = Number(r.phaseOffset);
  const phaseAt = Number(r.phaseAt);
  const habituation: Record<string, HabituationRecord> = {};
  if (r.habituation && typeof r.habituation === 'object' && !Array.isArray(r.habituation)) {
    for (const [key, value] of Object.entries(r.habituation as Record<string, unknown>)) {
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const v = value as Record<string, unknown>;
      const at = Number(v.at);
      const count = Number(v.count);
      if (Number.isFinite(at) && Number.isFinite(count) && count > 0) {
        const record: HabituationRecord = { at, count };
        if (v.direction === 1 || v.direction === -1) record.direction = v.direction;
        habituation[key] = record;
      }
    }
  }
  // Relational and support fields default to empty when absent.
  const relations = sanitizeRelations(r.relations, now);
  const activeCandidate = sanitizePartnerId(r.activePartnerId);
  const activePartnerId = activeCandidate && relations[activeCandidate] ? activeCandidate : null;
  const cueAt: Record<string, number> = {};
  const rawCues = r.cueAt && typeof r.cueAt === 'object' && !Array.isArray(r.cueAt)
    ? r.cueAt as Record<string, unknown> : {};
  const recent: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(rawCues)) {
    const t = Number(value);
    if (key === '' || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    // Drop entries older than one cue window: they can never make cueDue true.
    if (Number.isFinite(t) && t >= 0 && now - t < CUE_TTL_MS) recent.push([key, t]);
  }
  // Keep only the newest entries when the ledger exceeds its bound.
  recent.sort((a, b) => b[1] - a[1]);
  for (const [key, t] of recent.slice(0, MAX_CUE_ENTRIES)) cueAt[key] = t;
  const support = Number(r.supportBuffer);
  const supportAt = Number(r.supportAt);
  const load = Number(r.load);
  const loadAt = Number(r.loadAt);
  return {
    version: 4,
    // Backward-compatible: old stored runtimes have no load field -> 0.
    load: Number.isFinite(load) ? Math.max(0, Math.min(MAX_LOAD, load)) : 0,
    loadAt: Number.isFinite(loadAt) ? Math.max(0, Math.min(1e15, loadAt)) : Date.now(),
    phaseOffset: Number.isFinite(phase)
      ? Math.max(-MAX_PHASE_OFFSET_HOURS, Math.min(MAX_PHASE_OFFSET_HOURS, phase)) : 0,
    phaseAt: Number.isFinite(phaseAt) ? Math.max(0, Math.min(1e15, phaseAt)) : now,
    habituation,
    relations,
    activePartnerId,
    cueAt,
    supportBuffer: Number.isFinite(support) ? Math.max(0, Math.min(1, support)) : 0,
    supportAt: Number.isFinite(supportAt) ? Math.max(0, Math.min(1e15, supportAt)) : Date.now(),
  };
}

/** Normalize any stored core shape into a complete CoreState. */
export function toCoreState(raw: unknown, cfg?: CoreConfig, now = Date.now()): CoreState {
  return sanitizeState(raw, cfg ?? coreConfigFor(undefined), now);
}

/** Fresh core state for a new agent. */
export function initialCoreState(cfg: CoreConfig, now = Date.now()): CoreState {
  return initialState(cfg, now);
}
