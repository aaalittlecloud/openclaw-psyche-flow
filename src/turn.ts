/**
 * Host turn orchestration and the only caller of `advance()`. Resolves config,
 * schedule context and (optionally) cron events, then returns the next state.
 * Persistence stays with the caller: `set()` or durable `commit()`.
 */
import { resolveForAgent, type ResolvedConfig } from './config.js';
import { activityPlan, isCueOnset, type ActivityPlan } from './bridge/activity.js';
import { scheduleIntervals } from './schedule-intervals.js';
import {
  advance, emptyBridgeRuntime,
  type PsycheInput, type BridgeOutput, type AdvanceInput, type AdvanceResult,
} from './bridge/index.js';
import { rollEvents, expireEffects, type RollResult } from './events.js';
import { currentActivity, localHourInZone, type CurrentActivity } from './schedule.js';
import type { AgentState, ScheduleItem } from './types.js';

/** Everything the host needs to know about this turn's schedule and identity. */
export interface TurnContext {
  schedule: ScheduleItem[];
  localHour: number;
  activity: CurrentActivity;
  plan: ActivityPlan | null;
  cueOnset: boolean;
  cueKey: string | null;
  /** Effective config after per-agent overrides. */
  cfg: ResolvedConfig;
}

/** Resolve effective config and schedule context once, for every entry point. */
export function turnContext(state: AgentState, config: ResolvedConfig, now: number): TurnContext {
  const cfg = resolveForAgent(config, state.overrides);
  const schedule = [...cfg.scheduleItems, ...state.scheduleItems];
  const activity = currentActivity(schedule, now, cfg.timezone);
  const localHour = localHourInZone(now, cfg.timezone);
  const item = activity.kind === 'item' ? activity.item : null;
  const plan = item && activityPlan(item.kind, item.intensity);
  const cueOnset = !!(item && plan?.zeitgeber && plan.cueIntensity !== 0 && isCueOnset(item.start, localHour));
  return { cfg, schedule, localHour, activity, plan, cueOnset, cueKey: item?.id || null };
}

export interface ApplyTurnOptions {
  /**
   * Roll cron events as part of this turn. True ONLY for the prompt-build
   * hook: tools and the read-only view submit explicit inputs and must never
   * consume an event opportunity or mutate event bookkeeping.
   */
  roll?: boolean;
}

export interface TurnResult {
  /** Transient replay ingredients, never part of AgentState. */
  transition?: { input: AdvanceInput; result: AdvanceResult };
  /** The activity used for this step, shared with read-only renderers. */
  activity: CurrentActivity;
  /** Next state to persist; never persisted by this module. */
  state: AgentState;
  /** Effective config used, for renderers and callers. */
  cfg: ResolvedConfig;
  /** Frozen snapshot for this turn. */
  output: BridgeOutput;
  /** Event roll, when requested — exposed for logging/telemetry only. */
  roll?: RollResult;
}

/** Translate produced cron events into the bridge's single input vocabulary. */
function firedInputs(roll: RollResult, now: number): PsycheInput[] {
  const inputs: PsycheInput[] = [];
  for (const f of roll.fired) {
    if (f.emotionDelta && Object.keys(f.emotionDelta).length > 0) {
      inputs.push({ kind: 'affectDelta', at: now, deltas: f.emotionDelta, source: 'cron' });
    }
    if (Number(f.sleepinessDelta) !== 0) {
      inputs.push({ kind: 'dose', at: now, sleep: f.sleepinessDelta });
    }
  }
  return inputs;
}

/**
 * Apply one turn through the single facade. Pure with respect to `state`:
 * the caller's state object is never mutated. Event roll, when enabled, is
 * folded into the same result so no caller writes event bookkeeping outside
 * this chain.
 */
export function applyTurn(
  state: AgentState,
  config: ResolvedConfig,
  now: number,
  inputs: PsycheInput[],
  options: ApplyTurnOptions = {},
): TurnResult {
  const ctx = turnContext(state, config, now);
  const roll = options.roll === true
    ? rollEvents(state, ctx.cfg, now, ctx.cfg.timezone)
    : undefined;
  const allInputs: PsycheInput[] = roll ? [...inputs, ...firedInputs(roll, now)] : inputs;

  const spans = scheduleIntervals(ctx.schedule, ctx.cfg.timezone,
    Math.min(state.core.sleepAt, state.core.driftAt), now);
  const input: AdvanceInput = {
    ...(spans.length ? { intervals: spans } : {}),
    core: state.core,
    runtime: state.bridge ?? emptyBridgeRuntime(now),
    config: ctx.cfg.core,
    inputs: allInputs,
    now,
    localHour: ctx.localHour,
    plan: ctx.plan,
    cueOnset: ctx.cueOnset,
    cueKey: ctx.cueKey,
    outputRates: ctx.cfg.outputRates,
    loadEnabled: ctx.cfg.loadEnabled,
  };
  const result = advance(input);

  const next: AgentState = {
    ...state,
    ...(roll ? {
      activeEffects: expireEffects(roll.activeEffects, now),
      eventLastHit: roll.eventLastHit,
      eventLastMinute: roll.eventLastMinute,
    } : {}),
    core: result.core,
    bridge: result.runtime,
  };
  return {
    state: next, cfg: ctx.cfg, activity: ctx.activity, output: result.output, roll,
    ...(ctx.cfg.traceEnabled ? { transition: { input, result } } : {}),
  };
}
