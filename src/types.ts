/**
 * Shared domain types (no imports from stateful modules, so no cycles).
 *
 * The persisted agent value at `agent:<agentId>` is `AgentState`. Dynamic state lives in `core`;
 * config overrides, schedule, events and idempotency records sit beside it. Every field has a sanitizer
 * in state.ts; reads never trust the store.
 */
import type { EmotionId, CoreState } from './core/index.js';
import type { BridgeRuntimeState } from './bridge/index.js';

export type { EmotionId };
export type { CoreState, BridgeRuntimeState };

/** A one-shot mood delta from psyche_feel or a random event: −1..1 on any of the eight emotions. */
export type EmotionDelta = Partial<Record<EmotionId, number>>;

import type { ActivityKind } from './bridge/activity.js';

/** Schedule entry: weekday (1..7) or date, start/end HH:mm. Declares WHAT the agent is doing. */
export interface ScheduleItem {
  id: string;
  title: string;
  weekday?: number;
  date?: string;
  start: string;
  end: string;
  note: string;
  /** Behaviourally observable activity type; the bridge maps it to the lawful core channels. */
  kind: ActivityKind;
  /** Cue strength / mental load of this activity in 0..1 (default 1). */
  intensity?: number;
}

/** Random event: cron-triggered, probability-gated one-shot effect with a visible text effect. */
export interface RandomEvent {
  id: string;
  name: string;
  text: string;
  cron: string;
  probability: number;
  cooldownDays: number;
  durationMinutes: number;
  exclusiveGroup: string;
  emotionDelta: EmotionDelta;
  sleepinessDelta: number;
}

/** In-progress event effect. */
export interface ActiveEffect {
  eventId: string;
  id: string;
  name: string;
  text: string;
  endsAt: number;
}

/**
 * Per-agent config overrides; unset fields fall back to global config.
 * Model fields use the core's names: personality / dynamics / affect / sleep /
 * friction.
 */
export interface AgentOverrides {
  personality?: unknown;
  dynamics?: unknown;
  affect?: unknown;
  sleep?: unknown;
  friction?: unknown;
  timezone?: string;
  /** Optional individual trait in whole years (1..120). Group-level prior, not a measured constant. */
  age?: number;
  /** Optional group-level prior; null/unset = unknown. Never a personality or role. */
  sex?: 'male' | 'female' | null;
  /** Capability switches: whether the model MAY use voice / stickers. No frequency. */
  voiceOutput?: boolean;
  stickersOutput?: boolean;
  randomEvents?: RandomEvent[];
  randomEventsEnabled?: boolean;
}

/** Random-event roll config (switch + list), read from effective config. */
export interface RandomEventsConfigLike {
  randomEventsEnabled?: unknown;
  randomEvents?: unknown;
}

/**
 * Host-side output metering. These are HOST concepts (characters, stickers,
 * media items), deliberately kept OUT of the scientific core. The host counts
 * them, converts them to abstract sleep/friction doses, and the core only ever
 * sees the doses.
 */
export interface OutputCounts {
  textLength: number;
  voiceChars: number;
  stickerCount: number;
  mediaCount: number;
}

/** Engineering rates per output unit, for one pressure channel. */
export interface OutputRates {
  textPerChar: number;
  voicePerChar: number;
  stickerPerItem: number;
  mediaPerItem: number;
}

/** The two pressure channels an output can feed. */
export interface OutputRateSet {
  sleep: OutputRates;
  friction: OutputRates;
}

/**
 * Persisted agent state, version 4.
 * `core` is the scientific CoreState (no host vocabulary); `bridge` holds the
 * adapter's runtime (circadian phase + habituation). Stored records are
 * normalized by the core sanitizer on read.
 */
export interface AgentState {
  version: 4;
  agentId: string;
  core: CoreState;
  bridge: BridgeRuntimeState;
  /** Recent runIds for agent_end idempotency (persisted, bounded FIFO). */
  recentRuns: string[];
  activeEffects: ActiveEffect[];
  eventLastHit: Record<string, number>;
  /** Last consumed cron TARGET minute per event (UTC epoch minutes; catch-up safe). */
  eventLastMinute: Record<string, number>;
  scheduleItems: ScheduleItem[];
  overrides: AgentOverrides;
}
