/**
 * PsycheFlow bridge — deterministic replay of a turn sequence.
 *
 * Why this exists. A simulation with no objective truth to fit against can
 * still be held to a weaker but real scientific standard: INTERNAL
 * CONSISTENCY. Given the same start state, config and inputs, the exact same
 * trajectory must come out; trends must be monotone where the model claims
 * they are; values must stay inside their declared bounds. This module makes
 * those claims machine-checkable without adding a second mathematics — every
 * frame is produced by the one facade `advance()` and nothing else.
 *
 * No state is mutated: the caller's core/runtime/config and every turn's
 * input array are left untouched. Frames are frozen so a renderer cannot
 * retroactively alter a past observation.
 */
import { advance } from './facade.js';
import type { ActivityPlan } from './activity.js';
import type { CoreState, CoreConfig } from '../core/index.js';
import type { BridgeRuntimeState, BridgeOutput, PsycheInput } from './types.js';

/** One turn in a replayed sequence. All fields map 1:1 onto `advance()`. */
export interface ReplayTurn {
  now: number;
  localHour: number;
  inputs?: PsycheInput[];
  plan?: ActivityPlan | null;
  cueOnset?: boolean;
  cueKey?: string | null;
}

/** One frozen observation in the replayed trajectory. */
export interface ReplayFrame {
  index: number;
  core: CoreState;
  runtime: BridgeRuntimeState;
  output: BridgeOutput;
}

export interface ReplayInput {
  core: CoreState;
  runtime: BridgeRuntimeState;
  config: CoreConfig;
  turns: readonly ReplayTurn[];
}

/**
 * Replay a sequence through the single transition operator. Pure and
 * deterministic: no clocks are read, no randomness, no hidden state.
 * An empty turn list returns an empty trajectory (not a re-snapshot of the
 * start state) — the caller can seed its own frame zero from the inputs.
 */
export function replay(input: ReplayInput): ReplayFrame[] {
  const turns = Array.isArray(input.turns) ? input.turns : [];
  let core = input.core;
  let runtime = input.runtime;
  const frames: ReplayFrame[] = [];
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i] ?? {};
    const result = advance({
      core,
      runtime,
      config: input.config,
      inputs: Array.isArray(turn.inputs) ? turn.inputs : [],
      now: turn.now,
      localHour: turn.localHour,
      plan: turn.plan ?? null,
      cueOnset: turn.cueOnset === true,
      cueKey: turn.cueKey ?? null,
    });
    core = result.core;
    runtime = result.runtime;
    frames.push(Object.freeze({ index: i, core, runtime, output: result.output }));
  }
  return frames;
}
