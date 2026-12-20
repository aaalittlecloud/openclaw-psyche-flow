/**
 * PsycheFlow bridge — host config -> CoreConfig.
 *
 * The host expresses personality as a named whole-vector preset or a raw five-vector,
 * plus optional per-system overrides. The core receives ONLY a complete CoreConfig.
 * Field names match the core: personality / dynamics / affect / sleep / friction.
 */
import { coreConfigFor, mergeCoreConfig, type CoreConfig } from '../core/index.js';

/** Host-facing model configuration, all names aligned with the core. */
export interface ModelConfigInput {
  /** Whole-vector preset id or a partial/full Big Five vector. */
  personality?: unknown;
  /** Per-emotion baseline / half-life overrides. */
  dynamics?: unknown;
  /** Affect dynamics overrides (coupling, gains, drift...). */
  affect?: unknown;
  /** Homeostatic / circadian overrides. */
  sleep?: unknown;
  /** Friction overrides. */
  friction?: unknown;
}

/** Resolve a preset or vector into a full CoreConfig, then apply explicit overrides. */
export function toCoreConfig(input: ModelConfigInput, base?: CoreConfig): CoreConfig {
  const seed = base ?? coreConfigFor(input.personality);
  return mergeCoreConfig(seed, {
    personality: input.personality,
    dynamics: input.dynamics,
    affect: input.affect,
    sleep: input.sleep,
    friction: input.friction,
  });
}
