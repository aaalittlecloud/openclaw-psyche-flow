/**
 * openclaw-psyche-flow — agent-state persistence wrapper (openKeyedStoreV2).
 *
 * Agent-state key = `agent:<agentId>`; an in-memory cache avoids re-reading disk every turn;
 * writes are best-effort with a timeout fallback, and never throw, so a host state-API failure
 * cannot take down the injection main path.
 */
import { defaultAgentState, sanitizeAgentState, hasRun, markRun } from './state.js';
import type { AgentState } from './types.js';
import type { ResolvedConfig } from './config.js';
import { noopLog, type Logger } from './log.js';

/** Agent-state store key prefix. */
export const AGENT_KEY_PREFIX = 'agent:';
/** Per-agent write timeout (ms); on timeout the write degrades to background and doesn't block the caller. */
const WRITE_TIMEOUT_MS = 1500;
/** Cache cap (approximate LRU: evict the oldest half when exceeded). */
const CACHE_MAX = 64;

/** Minimal interface compatible with api.runtime.state.openKeyedStoreV2<T>. */
export interface KeyedStoreBackend<T> {
  lookup(key: string): Promise<T | undefined>;
  register(key: string, value: T): Promise<void>;
  registerIfAbsent(key: string, value: T): Promise<boolean>;
}

export type AgentStoreBackend = KeyedStoreBackend<AgentState>;

export function agentKeyOf(agentId: unknown): string {
  return `${AGENT_KEY_PREFIX}${String(agentId ?? '')}`;
}

/** Limit how long the caller waits. An unfinished write still owns its key. */
export async function waitForWrites(writes: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([writes, new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Cached agent-state accessor. */
export class AgentStateStore {
  private readonly backend: AgentStoreBackend;
  private readonly cache = new Map<string, AgentState>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, AgentState>();
  private readonly writers = new Map<string, Promise<void>>();
  private readonly writeTimeoutMs: number;
  private readonly getTemplate?: () => ResolvedConfig | null | undefined;
  private readonly log: Logger;

  constructor(
    backend: AgentStoreBackend,
    getTemplate?: () => ResolvedConfig | null | undefined,
    writeTimeoutMs = WRITE_TIMEOUT_MS,
    log: Logger = noopLog,
  ) {
    this.backend = backend;
    this.getTemplate = getTemplate;
    this.writeTimeoutMs = writeTimeoutMs;
    this.log = log;
  }

  /** Only a confirmed missing record can start from defaults. */
  async get(agentId: string): Promise<AgentState> {
    const key = agentKeyOf(agentId);
    const cached = this.cache.get(key);
    if (cached) {
      // Map iteration order is our approximate LRU order. Promote hot entries so
      // a busy agent is not evicted just because many cold agents were read later.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return structuredClone(cached);
    }
    let state: AgentState;
    try {
      const raw = await this.backend.lookup(key);
      const template = this.getTemplate?.();
      state = raw ? sanitizeAgentState(raw, template) : defaultAgentState(agentId, template);
    } catch (error) {
      // A transient read failure must not turn the next prompt into a reset.
      this.log.warn(`state lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new Error('Agent state is temporarily unavailable. Please retry.', { cause: error });
    }
    // An unlocked query can race a tool write during lookup.
    const newer = this.cache.get(key);
    if (newer) return structuredClone(newer);
    // Backfill agentId so the read state is self-consistent with its store key.
    if (!state.agentId) state.agentId = agentId;
    this.cachePut(key, state);
    return structuredClone(state);
  }

  /**
   * Cache is authoritative: update it now, enqueue a coalesced background write,
   * never await the backend. Only one register call per key can be in flight.
   */
  async set(agentId: string, state: AgentState): Promise<void> {
    const key = agentKeyOf(agentId);
    const cleaned = sanitizeAgentState(state, this.getTemplate?.());
    if (!cleaned.agentId) cleaned.agentId = agentId;
    this.cachePut(key, cleaned);
    this.pending.set(key, cleaned);
    if (!this.writers.has(key)) this.writers.set(key, this.drain(key));
  }

  /** A timed-out flush must never let a slow register overwrite a newer one. */
  private async drain(key: string): Promise<void> {
    try {
      for (;;) {
        const value = this.pending.get(key);
        if (!value) return;
        this.pending.delete(key);
        await this.persist(key, value);
      }
    } finally {
      this.writers.delete(key);
    }
  }

  private async persist(key: string, value: AgentState): Promise<void> {
    try {
      await this.backend.register(key, value);
    } catch (error) {
      this.log.error(`state persist failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Wait for this agent's writer, including any coalesced pending value. */
  async flush(agentId: string, timeoutMs = WRITE_TIMEOUT_MS): Promise<void> {
    const writer = this.writers.get(agentKeyOf(agentId));
    if (writer) await waitForWrites(writer, timeoutMs);
  }

  /** Graceful shutdown waits for the current writers under one shared deadline. */
  async flushAll(timeoutMs = WRITE_TIMEOUT_MS): Promise<void> {
    await waitForWrites(Promise.all(this.writers.values()), timeoutMs);
  }

  private cachePut(key: string, value: AgentState): void {
    if (this.cache.size >= CACHE_MAX && !this.cache.has(key)) {
      // Approximate LRU: evict the oldest half.
      let remaining = Math.ceil(CACHE_MAX / 2);
      for (const k of this.cache.keys()) {
        if (this.writers.has(k)) continue;
        this.cache.delete(k);
        if (--remaining === 0) break;
      }
    }
    this.cache.set(key, value);
  }

  /** Serialize get→modify→set per agent; a failed operation never blocks the next. */
  async withAgentLock<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    const key = agentKeyOf(agentId);
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  /** Atomic read→mutate→persist under the same per-agent lock as hooks; errors propagate, no write. */
  async mutate<T>(agentId: string, fn: (state: AgentState) => Promise<T> | T): Promise<T> {
    return this.withAgentLock(agentId, async () => {
      const state = await this.get(agentId);
      const result = await fn(state);
      await this.set(agentId, state);
      return result;
    });
  }

  /**
   * A failed build leaves the run retryable. After a successful build the
   * state and run id enter cache together. Restart deduplication requires a
   * successful backend write, which can outlive the bounded flush.
   */
  async commitWithRun(
    agentId: string,
    runId: unknown,
    build: (state: AgentState) => AgentState | Promise<AgentState>,
    onAccepted?: () => void,
  ): Promise<boolean> {
    return this.withAgentLock(agentId, async () => {
      const state = await this.get(agentId);
      const hasId = typeof runId === 'string' && runId !== '';
      if (hasId && hasRun(state, runId)) return false;
      const next = await build(state);
      await this.set(agentId, hasId ? markRun(next, runId) : next);
      onAccepted?.();
      await this.flush(agentId, this.writeTimeoutMs);
      return true;
    });
  }

  /** Replace state and wait for a bounded persist; used by agent_end for durability. */
  async commit(agentId: string, next: AgentState): Promise<void> {
    await this.withAgentLock(agentId, async () => {
      await this.set(agentId, next);
      await this.flush(agentId, this.writeTimeoutMs);
    });
  }
}
