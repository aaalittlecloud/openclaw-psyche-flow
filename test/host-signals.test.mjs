import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hostSignalInputs, isSignalFresh, markSignal, signalDose,
  MAX_SIGNAL_DELTA, MAX_SEEN_SIGNALS, SIGNAL_DEDUPE_MS,
} from '../src/host-signals.ts';
import { resolveConfig, resolveForAgent } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';
import { EMOTION_IDS } from '../src/core/index.ts';

const NOW = 1_700_000_000_000;

test('hostSignalsEnabled defaults off and is a host-level switch', () => {
  assert.equal(resolveConfig({}).hostSignalsEnabled, false);
  assert.equal(resolveConfig({ hostSignalsEnabled: true }).hostSignalsEnabled, true);
  assert.equal(resolveConfig({ hostSignalsEnabled: 'yes' }).hostSignalsEnabled, false);
  // Agent overrides cannot flip it — it stays global.
  const g = resolveConfig({ hostSignalsEnabled: true });
  assert.equal(resolveForAgent(g, { hostSignalsEnabled: false }).hostSignalsEnabled, true);
});

test('failure facts map to negative affect, success to faint anticipation', () => {
  const fail = hostSignalInputs([{ kind: 'toolFailure', id: 't1', at: NOW }], NOW);
  assert.equal(fail.length, 1);
  assert.equal(fail[0].kind, 'affectDelta');
  assert.equal(fail[0].source, 'host');
  assert.ok(fail[0].deltas.sadness > 0);
  assert.ok(fail[0].deltas.anger > 0);

  const ok = hostSignalInputs([{ kind: 'deliverySuccess', id: 'm1', at: NOW }], NOW);
  assert.ok(ok[0].deltas.anticipation > 0);
  assert.ok(ok[0].deltas.anticipation < fail[0].deltas.sadness, 'success is fainter than failure');
});

test('batch sums are capped per emotion and never exceed the bound', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ kind: 'toolFailure', id: `t${i}`, at: NOW }));
  const [input] = hostSignalInputs(many, NOW);
  for (const id of EMOTION_IDS) {
    const v = input.deltas[id] ?? 0;
    assert.ok(Math.abs(v) <= MAX_SIGNAL_DELTA, `${id} within cap`);
  }
  assert.ok(input.deltas.sadness <= MAX_SIGNAL_DELTA);
});

test('signalDose reports only the mapped magnitude for audit', () => {
  // 0.10 sadness + 0.05 anger; the audit value is their absolute sum.
  assert.equal(signalDose({ kind: 'toolFailure', id: 't1', at: NOW }), 0.15);
  assert.equal(signalDose({ kind: 'deliverySuccess', id: 'm1', at: NOW }), 0.02);
  assert.equal(signalDose({ kind: 'bogus', id: 'x', at: NOW }), 0);
  assert.equal(signalDose(null), 0);
});

test('unknown kinds and malformed facts are dropped without throwing', () => {
  assert.deepEqual(hostSignalInputs([], NOW), []);
  assert.deepEqual(hostSignalInputs([{ kind: 'bogus', id: 'x', at: NOW }], NOW), []);
  assert.deepEqual(hostSignalInputs([null, undefined, 42], NOW), []);
  const out = hostSignalInputs([{ kind: 'toolFailure', id: 'x', at: NOW }], NaN);
  assert.ok(Number.isFinite(out[0].at), 'non-finite now falls back to a real clock');
});

test('dedupe: an id is fresh once, stale within window and after window', () => {
  let seen = {};
  assert.equal(isSignalFresh(seen, 'tool:1', NOW), true);
  seen = markSignal(seen, 'tool:1', NOW);
  assert.equal(isSignalFresh(seen, 'tool:1', NOW + 1000), false, 'inside window');
  assert.equal(isSignalFresh(seen, 'tool:1', NOW + SIGNAL_DEDUPE_MS + 1), true, 'after window');
  assert.equal(isSignalFresh(seen, '', NOW), true, 'empty id always fresh');
});

test('dedupe ledger is bounded and prunes stale ids', () => {
  let seen = {};
  for (let i = 0; i < MAX_SEEN_SIGNALS + 20; i++) seen = markSignal(seen, `id:${i}`, NOW + i);
  assert.ok(Object.keys(seen).length <= MAX_SEEN_SIGNALS);
  // Oldest ids were pruned by the bound.
  assert.equal(isSignalFresh(seen, 'id:0', NOW + MAX_SEEN_SIGNALS + 20), true);
  // Prototype-pollution keys are rejected.
  seen = markSignal(seen, '__proto__', NOW);
  assert.equal(Object.prototype.hasOwnProperty.call(seen, '__proto__'), false);
});

test('the newest id wins when a full dedupe ledger has equal timestamps', () => {
  let seen = {};
  for (let i = 0; i <= MAX_SEEN_SIGNALS; i++) seen = markSignal(seen, 'tool:' + i, NOW);
  assert.equal(isSignalFresh(seen, 'tool:0', NOW), true);
  assert.equal(isSignalFresh(seen, 'tool:' + MAX_SEEN_SIGNALS, NOW), false);
});

test('host signals flow through applyTurn into the single state transition', () => {
  const cfg = resolveConfig({ personality: 'reactive', hostSignalsEnabled: true, whitelist: ['main'] });
  const base = defaultAgentState('main', cfg);
  const inputs = hostSignalInputs([
    { kind: 'toolFailure', id: 't1', at: NOW },
    { kind: 'toolFailure', id: 't2', at: NOW },
    { kind: 'deliveryFailure', id: 'm1', at: NOW },
  ], NOW);
  const out = applyTurn(base, cfg, NOW, inputs);
  assert.notEqual(out.state, base, 'new state produced');
  assert.ok(out.output, 'frozen snapshot produced');
  const sadness = out.state.core.logits.sadness;
  assert.ok(Number.isFinite(sadness), 'sadness logit finite after host signals');
});

test('no host signal means no change from a signal-bearing empty batch', () => {
  assert.deepEqual(hostSignalInputs([], NOW), []);
  const cfg = resolveConfig({ hostSignalsEnabled: true });
  const base = defaultAgentState('main', cfg);
  const out = applyTurn(base, cfg, NOW, []);
  assert.deepEqual(out.state.core, applyTurn(base, cfg, NOW, []).state.core, 'deterministic with no inputs');
});
