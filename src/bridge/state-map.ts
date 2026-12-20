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

/** Fresh bridge runtime: no history, no partners, no cue ledger, no support. */
export function emptyBridgeRuntime(now = Date.now()): BridgeRuntimeState {
  return {
    version: 4, phaseOffset: 0, phaseAt: now, habituation: {}, relations: {},
    activePartnerId: null, cueAt: {}, supportBuffer: 0, supportAt: now,
  };
}

/** Sanitize a stored bridge runtime; total, never throws. */
export function sanitizeBridgeRuntime(raw: unknown): BridgeRuntimeState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyBridgeRuntime();
  const r = raw as Record<string, unknown>;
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
        habituation[key] = { at, count };
      }
    }
  }
  // Relational and support fields default to empty when absent.
  const relations = sanitizeRelations(r.relations, Date.now());
  const activeCandidate = sanitizePartnerId(r.activePartnerId);
  const activePartnerId = activeCandidate && relations[activeCandidate] ? activeCandidate : null;
  const cueAt: Record<string, number> = {};
  const rawCues = r.cueAt && typeof r.cueAt === 'object' && !Array.isArray(r.cueAt)
    ? r.cueAt as Record<string, unknown> : {};
  for (const [key, value] of Object.entries(rawCues)) {
    const t = Number(value);
    if (key === '' || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (Number.isFinite(t) && t >= 0) cueAt[key] = t;
  }
  const support = Number(r.supportBuffer);
  const supportAt = Number(r.supportAt);
  return {
    version: 4,
    phaseOffset: Number.isFinite(phase)
      ? Math.max(-MAX_PHASE_OFFSET_HOURS, Math.min(MAX_PHASE_OFFSET_HOURS, phase)) : 0,
    phaseAt: Number.isFinite(phaseAt) ? Math.max(0, Math.min(1e15, phaseAt)) : Date.now(),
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
