/**
 * Persistence for raw global config fields and the master schedule. CoreConfig
 * is always re-derived by resolveConfig(), never persisted as a second truth.
 * The persona catalog stays hardcoded in persona.ts to avoid a second source
 * and an import cycle.
 */
import { resolveConfig, type ResolvedConfig } from './config.js';
import { sanitizeScheduleItems, type ScheduleItem } from './schedule.js';
import { waitForWrites, type KeyedStoreBackend } from './state-store.js';
import { noopLog, type Logger } from './log.js';

export type TemplateState = Record<string, unknown>;

/** Fields persisted in the global template. Admin switches stay in openclaw.json. */
export const TEMPLATE_FIELD_KEYS = [
  'personality', 'dynamics', 'affect', 'sleep', 'friction',
  'timezone', 'initialSleepiness', 'age', 'voiceOutput', 'stickersOutput', 'sleepChatGuard',
  'randomEventsEnabled', 'randomEvents',
] as const;

/** Extract persistable fields from ResolvedConfig (model fields from the core). */
export function templateFromConfig(cfg: ResolvedConfig): TemplateState {
  const core = cfg.core;
  return {
    version: 3,
    // Keep the id when available so persona-carried defaults survive reload.
    personality: cfg.personaId ?? (cfg.personaLabel
      ? { ...core.personality, name: cfg.personaLabel } : core.personality),
    dynamics: core.dynamics,
    affect: core.affect,
    sleep: { ...core.sleep, fatigueRates: cfg.outputRates.sleep },
    friction: { ...core.friction, rates: cfg.outputRates.friction },
    timezone: cfg.timezone,
    initialSleepiness: cfg.initialSleepiness,
    // Persona-derived defaults are not persisted as explicit config; otherwise
    // switching persona would leave the old age prior stuck.
    age: cfg.ageFromPersona ? null : cfg.age,
    voiceOutput: cfg.voiceOutput,
    stickersOutput: cfg.stickersOutput,
    sleepChatGuard: cfg.sleepChatGuard,
    randomEventsEnabled: cfg.randomEventsEnabled,
    randomEvents: cfg.randomEvents,
  };
}

export interface ScheduleState { version: 2; items: ScheduleItem[]; explicitlyEmpty?: true; }

export function scheduleFromConfig(cfg: ResolvedConfig): ScheduleState {
  return { version: 2, items: cfg.scheduleItems, ...(!cfg.scheduleItems.length ? { explicitlyEmpty: true as const } : {}) };
}

export function sanitizeScheduleState(raw: unknown): ScheduleState | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    return { version: 2, items: sanitizeScheduleItems(r.items),
      ...(r.explicitlyEmpty === true && Array.isArray(r.items) && !r.items.length ? { explicitlyEmpty: true as const } : {}) };
  }
  return null;
}

export function sanitizeTemplateState(raw: unknown): TemplateState | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return templateFromConfig(resolveConfig(raw));
  }
  return null;
}

/** Merge admin config, a persisted template and a persisted schedule into one raw source. */
export function mergeTemplateConfig(
  pluginRaw: Record<string, unknown>,
  persisted: TemplateState | null,
  persistedSchedule: ScheduleState | null,
): Record<string, unknown> {
  // An admin-set personality replaces the whole model bundle; stale template groups must not win.
  const modelKeys = ['dynamics', 'affect', 'sleep', 'friction'];
  const base = 'personality' in pluginRaw && persisted
    ? Object.fromEntries(Object.entries(persisted).filter(([k]) => !modelKeys.includes(k)))
    : persisted ?? {};
  const merged: Record<string, unknown> = { ...base, ...pluginRaw };
  // Legacy empty snapshots predate built-in routines. An intentional clear survives restart.
  if (!('scheduleItems' in merged) && persistedSchedule && (persistedSchedule.items.length || persistedSchedule.explicitlyEmpty)) {
    merged.scheduleItems = persistedSchedule.items;
  }
  return merged;
}

/** Serialize writes to one store key; later values wait for earlier writes. */
function serializedWriter<T>(
  backend: KeyedStoreBackend<T>, key: string, log: Logger, label: string,
) {
  let tail: Promise<void> = Promise.resolve();
  return {
    save(value: T): Promise<void> {
      const run = tail.then(async () => {
        try { await backend.register(key, value); }
        catch (error) { log.error(`${label} persist failed: ${error instanceof Error ? error.message : String(error)}`); }
      });
      tail = run;
      return run;
    },
    async flush(timeoutMs = 1500): Promise<void> {
      await waitForWrites(tail, timeoutMs);
    },
  };
}

export class TemplateStore {
  private readonly writer: ReturnType<typeof serializedWriter<TemplateState>>;
  constructor(
    private readonly backend: KeyedStoreBackend<TemplateState>,
    private readonly key = 'config:template',
    private readonly log: Logger = noopLog,
  ) {
    this.writer = serializedWriter(backend, key, log, 'template');
  }

  async load(): Promise<TemplateState | null> {
    try {
      const raw = await this.backend.lookup(this.key);
      if (!raw || typeof raw !== 'object') return null;
      return templateFromConfig(resolveConfig(raw));
    } catch (error) {
      this.log.warn(`template load failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  save(template: TemplateState): Promise<void> { return this.writer.save(template); }
  flush(timeoutMs?: number): Promise<void> { return this.writer.flush(timeoutMs); }
}

export class ScheduleStore {
  private readonly key: string;
  private readonly writer: ReturnType<typeof serializedWriter<Record<string, unknown>>>;
  constructor(
    private readonly backend: KeyedStoreBackend<Record<string, unknown>>,
    key = 'config:schedule',
    private readonly log: Logger = noopLog,
  ) {
    this.key = key;
    this.writer = serializedWriter(backend, key, log, 'schedule');
  }

  async load(): Promise<ScheduleState | null> {
    try {
      const raw = await this.backend.lookup(this.key);
      return sanitizeScheduleState(raw);
    } catch (error) {
      this.log.warn(`schedule load failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  save(state: ScheduleState): Promise<void> {
    return this.writer.save(state as unknown as Record<string, unknown>);
  }
  flush(timeoutMs?: number): Promise<void> { return this.writer.flush(timeoutMs); }
}
