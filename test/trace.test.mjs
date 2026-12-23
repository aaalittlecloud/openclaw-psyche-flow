import test from 'node:test';
import assert from 'node:assert/strict';
import { demo } from '../website/lab/demo.mjs';
import { MAX_TRACE_BYTES, MAX_FRAMES, parseTrace, verifyTrace, withoutInputs } from '../src/trace.ts';
import { TraceStore } from '../src/trace-store.ts';
import { advance, replay } from '../src/bridge/index.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { applyTurn } from '../src/turn.ts';
import { defaultAgentState } from '../src/state.ts';

test('tracing remains admin-only and leaves the simulation unchanged', () => {
  const cfg = resolveConfig({ traceEnabled: true });
  const base = defaultAgentState('x', cfg);
  const now = base.core.affectAt + 1;
  assert.equal(resolveConfig({ traceEnabled: 'yes' }).traceEnabled, false);
  assert.equal(resolveForAgent(cfg, { traceEnabled: false }).traceEnabled, true);
  const on = applyTurn(base, cfg, now, []);
  const off = applyTurn(base, { ...cfg, traceEnabled: false }, now, []);
  assert.deepEqual(off.state, on.state);
  assert.deepEqual(off.output, on.output);
  assert.equal(off.transition, undefined);
  assert.ok(on.transition);
});

test('bounded trace survives eviction, excludes partner ids and replays from isolated snapshots', (t) => {
  const cfg = resolveConfig({ traceEnabled: true, timezone: 'UTC' });
  const base = defaultAgentState('x', cfg);
  const start = base.core.affectAt;
  const store = new TraceStore();
  let state = base;
  for (let i = 0; i < MAX_FRAMES + 3; i++) {
    const now = start + i * 100;
    const inputs = i === 3 ? [{ kind: 'relationEvent', partnerId: 'friend', type: 'support' }] : [];
    const turn = applyTurn(state, cfg, now, inputs);
    store.record('x', 'report', turn);
    state = turn.state;
  }
  const archive = store.read('x');
  assert.equal(archive.frames.length, MAX_FRAMES);
  assert.equal(archive.frames[0].input.now, start + 300);
  assert.doesNotMatch(JSON.stringify(archive), /friend/);
  t.mock.method(Date, 'now', () => {
    throw new Error('unexpected live clock');
  });
  t.mock.method(Math, 'random', () => {
    throw new Error('unexpected random draw');
  });
  assert.deepEqual(verifyTrace(archive).at(-1).core, state.core);
  archive.frames[0].input.core.S = 99;
  assert.notEqual(store.read('x').frames[0].input.core.S, 99);
  assert.throws(() => verifyTrace(archive), /Frame 1/);
});

test('demo trajectories reproduce after JSON round-trip with effective events and read-only controls', () => {
  for (const profile of ['balanced', 'resilient', 'reactive']) {
    const archive = demo(profile);
    const json = JSON.stringify(archive);
    const parsed = parseTrace(json);
    const first = parsed.frames[0].input;
    const chain = replay({ ...first, turns: parsed.frames.map((f) => f.input) });
    assert.deepEqual(
      chain.map((f) => f.output),
      parsed.frames.map((f) => f.expected.output),
    );
    const pulse = parsed.frames[14];
    assert.ok(
      withoutInputs(pulse).output.core.intensities.anger < pulse.expected.output.core.intensities.anger,
    );
    assert.equal(JSON.stringify(parsed), json);
  }
});

test('rejects wrong formats, missing clocks and mismatches in runtime or gated events', () => {
  assert.throws(() => parseTrace('{}'), /format/);
  assert.throws(() => parseTrace('{"format":"psyche-flow/3.7/trace-1"}'), /3.7 viewer/);
  const a = demo();
  delete a.frames[2].input.now;
  assert.throws(() => verifyTrace(a), /Frame 3/);
  const b = demo();
  b.frames[0].expected.runtime.load = 1;
  assert.throws(() => verifyTrace(b), /runtime.load/);
  const c = demo();
  c.frames[4].expected.events = [];
  assert.throws(() => verifyTrace(c), /events/);
  const gap = demo();
  gap.frames.splice(4, 1);
  assert.throws(() => verifyTrace(gap), /Frame 5: discontinuity/);
  gap.frames[4].checkpoint = true;
  assert.equal(verifyTrace(gap).length, 48);
});

test('cue ids are aliased consistently and single-input controls retain the other pulses', () => {
  const sample = demo().frames[0];
  const input = {
    ...sample.input,
    cueKey: 'private-light',
    inputs: [
      { kind: 'affectDelta', at: sample.input.now, source: 'self', deltas: { joy: 0.5 } },
      { kind: 'affectDelta', at: sample.input.now, source: 'cron', deltas: { fear: 0.3 } },
    ],
  };
  const store = new TraceStore();
  store.record('x', 'prompt', { transition: { input, result: advance(input) } });
  const archive = store.read('x');
  assert.doesNotMatch(JSON.stringify(archive), /private-light/);
  assert.equal(verifyTrace(archive)[0].output.core.applied, 2);
  const control = withoutInputs(archive.frames[0], 0);
  assert.equal(control.output.core.applied, 1);
  assert.deepEqual(control.events.find((e) => e.kind === 'affectSet').deltas, { fear: 0.3 });
  assert.equal(control.runtime.phaseOffset, archive.frames[0].expected.runtime.phaseOffset);
});

test('replay forwards per-frame rates, switches and profile without falling back to live time', () => {
  const input = demo().frames[14].input;
  const turn = {
    ...input,
    loadEnabled: false,
    config: demo('reactive').frames[0].input.config,
    outputRates: resolveConfig({}).outputRates,
    inputs: [{ kind: 'output', runId: '', text: 100, voice: 20, media: 1, sticker: 1 }],
  };
  turn.outputRates.sleep.textPerChar = 0.22;
  const [frame] = replay({ ...input, turns: [turn] });
  assert.deepEqual(frame.output, advance(turn).output);
  assert.throws(() => replay({ ...input, turns: [{}] }), /clock/);
});

test('trace size uses UTF-8 bytes, including multibyte text', () => {
  const exact = '"' + '界'.repeat((MAX_TRACE_BYTES - 2) / 3) + '"';
  assert.equal(Buffer.byteLength(exact), MAX_TRACE_BYTES);
  assert.throws(() => parseTrace(exact), /format/);
  assert.throws(() => parseTrace(exact + ' '), /Trace too large/);
});
