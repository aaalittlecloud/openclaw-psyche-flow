/**
 * Host-side turn orchestration — the single place that assembles a state advance.
 *
 * `applyTurn()` resolves agent config, computes the schedule context, optionally
 * rolls events, translates them to `PsycheInput[]` and calls the facade. It is the
 * only host caller of `advance()`, which remains the only core transition.
 *
 * Persistence stays with the caller: `set()` (cache authoritative, fire-and-forget)
 * or `commit()` (durable, waits), according to its lifecycle needs. This module
 * only produces the next state.
 */
import { resolveForAgent, type ResolvedConfig } from './config.js';
import { stepContext } from './step-context.js';
import {
  advance, emptyBridgeRuntime,
  type PsycheInput, type BridgeOutput,
} from './bridge/index.js';
import type { ActivityPlan } from './bridge/activity.js';
import { rollEvents, expireEffects, type RollResult } from './events.js';
import type { CurrentActivity } from './schedule.js';
import type { AgentState } from './types.js';

/** Everything the host needs to know about this turn's schedule and identity. */
export interface TurnContext {
  /** Effective config after per-agent overrides. */
  cfg: ResolvedConfig;
  localHour: number;
  activity: CurrentActivity;
  plan: ActivityPlan | null;
  cueOnset: boolean;
  cueKey: string | null;
}

/** Resolve effective config and schedule context once, for every entry point. */
export function turnContext(state: AgentState, config: ResolvedConfig, now: number): TurnContext {
  const cfg = resolveForAgent(config, state.overrides);
  const { localHour, activity, plan, cueOnset, cueKey } = stepContext(cfg, now, state.scheduleItems);
  return { cfg, localHour, activity, plan, cueOnset, cueKey };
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

  const result = advance({
    core: state.core,
    runtime: state.bridge ?? emptyBridgeRuntime(),
    config: ctx.cfg.core,
    inputs: allInputs,
    now,
    localHour: ctx.localHour,
    plan: ctx.plan,
    cueOnset: ctx.cueOnset,
    cueKey: ctx.cueKey,
    outputRates: ctx.cfg.outputRates,
  });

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
  return { state: next, cfg: ctx.cfg, output: result.output, roll };
}
