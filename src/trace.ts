/**
 * Portable replay format. Capture the actual facade boundary after random
 * events have been rolled. Verification never calls the scheduler or store.
 */
import { advance, type AdvanceInput, type AdvanceResult } from './bridge/facade.js';

export const TRACE_FORMAT = 'psyche-flow/4.2/trace-4';
const TRACE_41 = 'psyche-flow/4.1/trace-3';
export const LEGACY_TRACE_FORMAT = 'psyche-flow/4.0/trace-2';
export const MAX_FRAMES = 64;
// The recorder stays bounded at 64. Offline experiments can cover a longer
// time horizon, e.g. 180 pairs of wake/sleep intervals plus a seed frame.
export const MAX_REPLAY_FRAMES = 512;
export const MAX_TRACE_BYTES = 8 * 1024 * 1024;
export type TraceSource = 'prompt' | 'report' | 'output';
export interface TraceFrame {
  /** Explicit boundary when the host normalized a snapshot between steps. */
  checkpoint?: true;
  source: TraceSource;
  input: AdvanceInput;
  expected: AdvanceResult;
}
export interface TraceArchive {
  format: typeof TRACE_FORMAT | typeof TRACE_41 | typeof LEGACY_TRACE_FORMAT;
  frames: TraceFrame[];
}

/** Absolute tolerance for Math.exp/tanh differences across JS engines. */
function difference(a: unknown, b: unknown, path = 'result'): string | undefined {
  if (a === b) return;
  if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-10) return;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return path;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  if (Object.keys(left).length !== Object.keys(right).length) return path;
  for (const key of Object.keys(left)) {
    if (!Object.hasOwn(right, key)) return path;
    const mismatch = difference(left[key], right[key], path + '.' + key);
    if (mismatch) return mismatch;
  }
}

export function discontinuity(previous: AdvanceResult, next: AdvanceInput): string | undefined {
  return (
    difference(previous.core, next.core, 'core') ?? difference(previous.runtime, next.runtime, 'runtime')
  );
}

/** Recompute forward, starting from the retained head or an explicit checkpoint. */
export function verifyTrace(archive: TraceArchive): AdvanceResult[] {
  if (String(archive?.format) === 'psyche-flow/3.7/trace-1') {
    throw new Error('Use the PsycheFlow 3.7 viewer for this legacy trace. Relationship dynamics changed in 4.0.');
  }
  if (
    ![TRACE_FORMAT, TRACE_41, LEGACY_TRACE_FORMAT].includes(archive?.format) ||
    !Array.isArray(archive.frames) ||
    !archive.frames.length ||
    archive.frames.length > MAX_REPLAY_FRAMES
  ) {
    throw new Error('Invalid trace format or frame count');
  }
  let previous: AdvanceResult | undefined;
  return archive.frames.map((frame, index) => {
    const input = frame?.input;
    const at = 'Frame ' + (index + 1);
    if (
      !input?.core ||
      !input.runtime ||
      !input.config ||
      !Number.isFinite(input.now) ||
      Math.abs(input.now) > 8.64e15 ||
      !Number.isFinite(input.localHour) ||
      (input.intervals !== undefined && (
        archive.format !== TRACE_FORMAT || !Array.isArray(input.intervals) || !input.intervals.length ||
        input.intervals.at(-1)?.until !== input.now ||
        input.intervals.some((span, i, all) => !span || !Number.isFinite(span.until) ||
          span.until <= (i ? all[i - 1].until : Math.min(input.core.sleepAt, input.core.driftAt)) ||
          typeof span.asleep !== 'boolean' || !Number.isFinite(span.tauWakeFactor) ||
          span.tauWakeFactor < 0.25 || span.tauWakeFactor > 2 ||
          !Number.isFinite(span.driftFactor) || span.driftFactor < 0 || span.driftFactor > 1)
      )) ||
      !Array.isArray(input.inputs) ||
      input.inputs.length > 1024 ||
      input.inputs.some(
        (item) =>
          !item ||
          typeof item.kind !== 'string' ||
          (archive.format === LEGACY_TRACE_FORMAT &&
            (('regulation' in item && item.regulation !== undefined) ||
             (item.kind === 'relationEvent' && item.type === 'restitution'))) ||
          (item.kind === 'affectDelta' && (!item.deltas || typeof item.deltas !== 'object')),
      ) ||
      !['prompt', 'report', 'output'].includes(frame.source)
    ) {
      throw new Error(at + ': invalid replay input');
    }
    if (previous && frame.checkpoint !== true) {
      const gap = discontinuity(previous, input);
      if (gap) throw new Error(at + ': discontinuity at ' + gap);
    }
    const start = previous && frame.checkpoint !== true
      ? { ...input, core: previous.core, runtime: previous.runtime }
      : input;
    const result = advance(start, archive.format === LEGACY_TRACE_FORMAT);
    const mismatch = difference(result, frame.expected);
    if (mismatch) throw new Error(at + ': mismatch at ' + mismatch);
    previous = result;
    return result;
  });
}

export function parseTrace(text: string): TraceArchive {
  if (text.length > MAX_TRACE_BYTES || new TextEncoder().encode(text).byteLength > MAX_TRACE_BYTES) {
    throw new Error('Trace too large');
  }
  const archive: TraceArchive = JSON.parse(text);
  verifyTrace(archive);
  return archive;
}

/** Control run: keep the same state, time and schedule, omit one or all inputs. */
export function withoutInputs(frame: TraceFrame, omit?: number, format: TraceArchive['format'] = TRACE_FORMAT): AdvanceResult {
  const inputs = omit === undefined ? [] : frame.input.inputs.filter((_, i) => i !== omit);
  return advance({ ...frame.input, inputs }, format === LEGACY_TRACE_FORMAT);
}
