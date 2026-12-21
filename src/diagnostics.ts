/**
 * Read-only observability for the host integration. Held in memory, never
 * injected into model prompts and never persisted: it is a debugging aid for
 * the user, not part of the state model. All functions are total and bounded.
 */
import type { HostSignalFact } from './host-signals.js';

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
}

/** A bounded ring of recent injection sizes for one agent. */
export interface InjectionSample {
  at: number;
  chars: number;
  mode: string;
  limit: number;
}

export interface AgentDiagnostics {
  signals: SignalCounters;
  /** Most-recent first, capped. */
  injections: InjectionSample[];
  lastInjectionAt: number;
}

/** Cap on retained injection samples per agent. */
export const MAX_INJECTION_SAMPLES = 16;

export interface Diagnostics {
  /** Read a copy; never returns the live object. */
  forAgent(agentId: string): AgentDiagnostics;
  noteBuffered(agentId: string, kind: HostSignalFact['kind']): void;
  noteConsumed(agentId: string, consumed: number, deduped: number): void;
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
});

const emptyAgent = (): AgentDiagnostics => ({
  signals: emptyCounters(), injections: [], lastInjectionAt: 0,
});

/** Clone with plain objects so callers can never mutate internal state. */
function cloneAgent(d: AgentDiagnostics): AgentDiagnostics {
  return {
    signals: { ...d.signals, byKind: { ...d.signals.byKind } },
    injections: d.injections.map((s) => ({ ...s })),
    lastInjectionAt: d.lastInjectionAt,
  };
}

export function createDiagnostics(): Diagnostics {
  const agents = new Map<string, AgentDiagnostics>();
  const get = (agentId: string): AgentDiagnostics => {
    let d = agents.get(agentId);
    if (!d) { d = emptyAgent(); agents.set(agentId, d); }
    return d;
  };
  return {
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
