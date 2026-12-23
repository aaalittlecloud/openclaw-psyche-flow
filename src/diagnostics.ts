/**
 * Read-only observability for the host integration. Held in memory, never
 * injected into model prompts and never persisted: it is a debugging aid for
 * the user, not part of the state model. All functions are total and bounded.
 */
import type { HostSignalFact } from './host-signals.js';
import type { SnapshotStatus } from './request-injection.js';

/** Whether a recorded outcome fact was applied or dropped by dedupe. */
export type SignalStatus = 'consumed' | 'deduped';

/**
 * One auditable outcome fact. Deliberately carries no message text, no raw
 * host id and no persona information: only the kind, its mapped dose, time
 * and whether it reached the core. Kept in memory only, never persisted.
 */
export interface SignalRecord {
  at: number;
  kind: HostSignalFact['kind'];
  /** Absolute mapped magnitude, rounded to three decimals. */
  dose: number;
  status: SignalStatus;
}

/** Counters for the opt-in host-outcome signal pipeline. */
export interface SignalCounters {
  /** Facts observed by the producer hooks. */
  buffered: number;
  /** Facts that passed dedupe and reached the core. */
  consumed: number;
  /** Facts dropped by the dedupe gate. */
  deduped: number;
  /** Buffered facts by kind. */
  byKind: Record<HostSignalFact['kind'], number>;
  /** Most-recent first, capped; audit trail for the event→state loop. */
  recent: SignalRecord[];
}

/** One auditable stress dose. No text, no identity — only magnitude. */
export interface StressRecord {
  at: number;
  /** Reported level in [0,1]. */
  level: number;
  source: 'self' | 'host';
}

/** Counters for the opt-in allostatic-load pipeline. */
export interface StressCounters {
  /** Number of accepted stressDose inputs. */
  doses: number;
  /** Sum of reported levels, rounded to three decimals. */
  totalLevel: number;
  /** Most-recent first, capped. */
  recent: StressRecord[];
}

/** A bounded ring of recent injection sizes for one agent. */
export interface InjectionSample {
  at: number;
  chars: number;
  mode: string;
  limit: number;
}

export interface AgentDiagnostics {
  requests: Record<SnapshotStatus, number>;
  signals: SignalCounters;
  stress: StressCounters;
  /** Most-recent first, capped. */
  injections: InjectionSample[];
  lastInjectionAt: number;
}

/** Cap on retained injection samples per agent. */
export const MAX_INJECTION_SAMPLES = 16;

/** Cap on retained signal audit records per agent. */
export const MAX_SIGNAL_RECORDS = 16;

/** Cap on retained stress dose audit records per agent. */
export const MAX_STRESS_RECORDS = 16;

export interface Diagnostics {
  readonly injectionPath: 'split' | 'combined';
  noteRequest(agentId: string, status: SnapshotStatus): void;
  /** Read a copy; never returns the live object. */
  forAgent(agentId: string): AgentDiagnostics;
  noteBuffered(agentId: string, kind: HostSignalFact['kind']): void;
  noteConsumed(agentId: string, consumed: number, deduped: number): void;
  noteSignalOutcome(
    agentId: string,
    kind: HostSignalFact['kind'],
    dose: number,
    status: SignalStatus,
    at: number,
  ): void;
  noteStressDose(agentId: string, level: number, source: StressRecord['source'], at: number): void;
  noteInjection(agentId: string, chars: number, mode: string, limit: number, at: number): void;
}

const SIGNAL_KINDS: ReadonlyArray<HostSignalFact['kind']> = [
  'toolFailure', 'toolSuccess', 'deliveryFailure', 'deliverySuccess',
];

const emptyCounters = (): SignalCounters => ({
  buffered: 0, consumed: 0, deduped: 0,
  byKind: {
    toolFailure: 0, toolSuccess: 0, deliveryFailure: 0, deliverySuccess: 0,
  },
  recent: [],
});

const emptyStress = (): StressCounters => ({ doses: 0, totalLevel: 0, recent: [] });

const emptyAgent = (): AgentDiagnostics => ({
  requests: { attached: 0, present: 0, unmatched: 0 },
  signals: emptyCounters(), stress: emptyStress(), injections: [], lastInjectionAt: 0,
});

/** Clone with plain objects so callers can never mutate internal state. */
function cloneAgent(d: AgentDiagnostics): AgentDiagnostics {
  return {
    requests: { ...d.requests },
    signals: {
      ...d.signals,
      byKind: { ...d.signals.byKind },
      recent: d.signals.recent.map((r) => ({ ...r })),
    },
    stress: { ...d.stress, recent: d.stress.recent.map((r) => ({ ...r })) },
    injections: d.injections.map((s) => ({ ...s })),
    lastInjectionAt: d.lastInjectionAt,
  };
}

export function createDiagnostics(injectionPath: Diagnostics['injectionPath'] = 'combined'): Diagnostics {
  const agents = new Map<string, AgentDiagnostics>();
  const get = (agentId: string): AgentDiagnostics => {
    let d = agents.get(agentId);
    if (!d) { d = emptyAgent(); agents.set(agentId, d); }
    return d;
  };
  return {
    injectionPath,
    noteRequest(agentId, status) { get(agentId).requests[status]++; },
    forAgent(agentId) {
      const d = agents.get(agentId);
      return d ? cloneAgent(d) : emptyAgent();
    },
    noteBuffered(agentId, kind) {
      if (!SIGNAL_KINDS.includes(kind)) return;
      const d = get(agentId);
      d.signals.byKind[kind] += 1;
      d.signals.buffered += 1;
    },
    noteConsumed(agentId, consumed, deduped) {
      const d = get(agentId);
      if (Number.isFinite(consumed)) d.signals.consumed += Math.max(0, Math.round(consumed));
      if (Number.isFinite(deduped)) d.signals.deduped += Math.max(0, Math.round(deduped));
    },
    noteSignalOutcome(agentId, kind, dose, status, at) {
      if (!SIGNAL_KINDS.includes(kind)) return;
      if (status !== 'consumed' && status !== 'deduped') return;
      const d = get(agentId);
      const record: SignalRecord = {
        at: Number.isFinite(at) ? at : Date.now(),
        kind,
        dose: Number.isFinite(dose) ? Math.max(0, Math.round(dose * 1000) / 1000) : 0,
        status,
      };
      d.signals.recent.unshift(record);
      if (d.signals.recent.length > MAX_SIGNAL_RECORDS) d.signals.recent.length = MAX_SIGNAL_RECORDS;
    },
    noteStressDose(agentId, level, source, at) {
      if (source !== 'self' && source !== 'host') return;
      const d = get(agentId);
      const clean = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
      d.stress.doses += 1;
      d.stress.totalLevel = Math.round((d.stress.totalLevel + clean) * 1000) / 1000;
      d.stress.recent.unshift({
        at: Number.isFinite(at) ? at : Date.now(),
        level: Math.round(clean * 1000) / 1000,
        source,
      });
      if (d.stress.recent.length > MAX_STRESS_RECORDS) d.stress.recent.length = MAX_STRESS_RECORDS;
    },
    noteInjection(agentId, chars, mode, limit, at) {
      const d = get(agentId);
      const sample: InjectionSample = {
        chars: Number.isFinite(chars) ? Math.max(0, Math.round(chars)) : 0,
        mode: typeof mode === 'string' ? mode : 'standard',
        limit: Number.isFinite(limit) ? Math.max(0, Math.round(limit)) : 0,
        at: Number.isFinite(at) ? at : Date.now(),
      };
      d.injections.unshift(sample);
      if (d.injections.length > MAX_INJECTION_SAMPLES) d.injections.length = MAX_INJECTION_SAMPLES;
      d.lastInjectionAt = sample.at;
    },
  };
}
