/**
 * Deterministic replay for internal-consistency checks: same start + inputs →
 * same trajectory, bounds respected. Every frame comes from the one facade
 * `advance()`; no state is mutated and frames are frozen.
 */
import { advance, type AdvanceInput } from './facade.js';
import type { CoreState, CoreConfig } from '../core/index.js';
import type { BridgeRuntimeState, BridgeOutput, PsycheInput } from './types.js';

/** One turn in a replayed sequence. All fields map 1:1 onto `advance()`. */
export interface ReplayTurn extends Omit<AdvanceInput, 'core' | 'runtime' | 'inputs' | 'config'> {
  inputs?: PsycheInput[];
  /** An override only for this frame, for changes to the effective profile. */
  config?: CoreConfig;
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
    const turn = turns[i];
    if (!Number.isFinite(turn?.now) || !Number.isFinite(turn?.localHour)) {
      throw new TypeError(`Missing replay clock at frame ${i}`);
    }
    const result = advance({
      ...turn,
      core,
      runtime,
      config: turn.config ?? input.config,
      inputs: Array.isArray(turn.inputs) ? turn.inputs : [],
    });
    core = result.core;
    runtime = result.runtime;
    frames.push(Object.freeze({ index: i, core, runtime, output: result.output }));
  }
  return frames;
}
