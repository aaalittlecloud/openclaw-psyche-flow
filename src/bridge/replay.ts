/**
 * Deterministic replay for internal-consistency checks: same start + inputs →
 * same trajectory, bounds respected. Every frame comes from the one facade
 * `advance()`; no state is mutated and frames are frozen.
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

/** Pure and deterministic; empty turns → empty trajectory. */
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
