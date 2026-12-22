import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, coreConfigFor } from '../src/core/index.ts';
import {
  advance, emptyBridgeRuntime, evaluate, gateRelations, evolveRelation, sanitizeRelationalState,
} from '../src/bridge/index.ts';
import { LEGACY_TRACE_FORMAT, TRACE_FORMAT, verifyTrace, withoutInputs } from '../src/trace.ts';
import { TraceStore } from '../src/trace-store.ts';
import { defaultAgentState } from '../src/state.ts';
import { resolveConfig } from '../src/config.ts';
import { applyTurn } from '../src/turn.ts';

const dims = Object.freeze({
  relevance: 1, goalImpact: -0.9, certainty: 0.3, control: 0.5, agency: 'other', unexpectedness: 0.2,
});
const event = { kind: 'relationEvent', partnerId: 'p', type: 'breach', appraisal: dims };
const inputFor = (inputs, profile = 'balanced') => {
  const config = coreConfigFor(profile);
  return { inputs, now: 0, localHour: 10, runtime: emptyBridgeRuntime(0), config, core: initialState(config, 0) };
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b);
const regulate = (strategy, strength = 1) => ({ strategy, strength });
const day = 86400000;
const fire = (r, eventType, now = 0, intensity = 1) =>
  gateRelations([{ op: 'event', partnerId: 'p', eventType, intensity }], r ? { p: r } : {}, 'p', now).relations.p;

test('published low/high rating contrasts anchor attenuation, separate from final core intensity', () => {
  // PMC4590533, self-rated negative experience (1–9), 27 participants.
  const relative = (watch, strategy) => (watch - strategy) / (watch - 1);
  const mild = (relative(2.87, 2.38) + relative(2.87, 2.34)) / 2;
  for (const [strategy, high] of [['distraction', 4.16], ['reappraisal', 4.45]]) {
    for (const [obstruction, target] of [[0.25, mild], [0.85, relative(5.84, high)]]) {
      const d = { ...dims, goalImpact: -obstruction };
      const raw = evaluate(d).deltas;
      for (const strength of [0, 0.5, 1]) {
        const regulation = regulate(strategy, strength);
        const result = advance(inputFor([{ kind: 'appraisal', appraisal: d, regulation }]));
        const e = result.evaluations[0];
        const expected = Math.round(target * 100) / 100 * strength;
        near(e.regulation.attenuation, expected);
        for (const id of ['anger', 'fear', 'sadness']) near(e.deltas[id], raw[id] * (1 - expected));
        assert.equal(e.deltas.surprise, raw.surprise);
        assert.equal(result.output.regulation, strength ? strategy : null);
      }
    }
  }
});

test('strategy targets one appraisal, preserving other reports, social evidence and the global cap', () => {
  const unrelated = { kind: 'affectDelta', source: 'cron', at: 0, deltas: { joy: 0.6, sadness: 0.1 } };
  const run = (regulation) => advance(inputFor([{ ...event, regulation }, unrelated]));
  const raw = run(), shifted = run(regulate('distraction')), reframed = run(regulate('reappraisal'));
  assert.deepEqual(raw.runtime.relations, shifted.runtime.relations);
  assert.equal(shifted.runtime.relations.p.interactions, 1);
  assert.equal(shifted.events.some(e => e.kind === 'reappraisal' || e.kind === 'affectRecovery'), false);
  assert.deepEqual(shifted.events.find(e => e.deltas?.joy), raw.events.find(e => e.deltas?.joy));
  assert.ok(shifted.evaluations[0].deltas.fear < reframed.evaluations[0].deltas.fear);
  assert.equal(shifted.output.core.applied, 3);
  for (const goalImpact of [0, 1]) {
    const appraisal = { ...dims, goalImpact };
    const inputs = { kind: 'appraisal', appraisal };
    assert.deepEqual(advance(inputFor([inputs])), advance(inputFor([{ ...inputs, regulation: regulate('distraction') }])));
  }
});

test('trait shifts are bounded, monotone in control and disappear at certainty and fixed endpoints', () => {
  const base = coreConfigFor('balanced').personality;
  for (const neuroticism of [-1, 0, 1]) for (const openness of [-1, 0, 1]) {
    const personality = { ...base, neuroticism, openness };
    for (let q = 0; q <= 10; q++) {
      let last = -1;
      for (let u = 0; u <= 100; u++) {
        const d = { ...dims, certainty: q / 10, control: u / 100 };
        const e = evaluate(d, 1, 1, 'reported', { personality });
        const c = e.effectiveControl;
        assert.ok(c > last && c >= 0 && c <= 1);
        if (!u || u === 100 || q === 10) near(c, d.control);
        assert.ok(Math.abs(c - d.control) <= 0.18 + 1e-12);
        last = c;
      }
    }
  }
  for (const item of [{ kind: 'appraisal', appraisal: dims }, event, { ...event, appraisal: undefined }]) {
    const run = p => advance(inputFor([item], p));
    const reactive = run('reactive'), resilient = run('resilient');
    assert.deepEqual(reactive.runtime.relations, resilient.runtime.relations);
    const [a] = reactive.evaluations, [b] = resilient.evaluations;
    assert.ok(a.effectiveControl < a.dimensions.control && b.effectiveControl > b.dimensions.control);
    assert.ok(a.deltas.fear > b.deltas.fear);
    assert.deepEqual(a.dimensions, b.dimensions);
  }
});

test('apology and restitution overlap, work once in either order and cannot purchase trust', () => {
  const hurt = fire(null, 'breach');
  const apology = fire(hurt, 'apology'), remedy = fire(hurt, 'restitution');
  assert.ok(remedy.strain < apology.strain && apology.strain < hurt.strain);
  near(fire(apology, 'restitution').strain, remedy.strain);
  near(fire(remedy, 'apology').strain, remedy.strain);
  near(fire(remedy, 'restitution').strain, remedy.strain);
  near(fire(apology, 'restitution', 0, 0.1).strain, apology.strain);
  for (const r of [apology, remedy]) {
    near(r.trust, hurt.trust);
    near(r.closeness, hurt.closeness);
    assert.ok(fire(r, 'followThrough').trust > r.trust);
  }
  near(fire(null, 'restitution').strain, 0);
});

test('only new harm is eligible, even after decay, a kept commitment and a minor new conflict', () => {
  const hurt = fire(null, 'breach');
  const kept = fire(hurt, 'followThrough', 14 * day);
  near(kept.repair.remaining, hurt.strain * 0.5 * 0.7);
  const a = fire(kept, 'restitution', 14 * day);
  const b = fire(a, 'conflict', 14 * day, 0.01);
  near(b.strain - a.strain, b.repair.remaining);
  assert.ok(fire(b, 'restitution', 14 * day).strain >= a.strain);
  const later = evolveRelation(evolveRelation(b, 15 * day), 28 * day);
  near(later.repair.remaining, b.repair.remaining / 2);
  const corrupt = sanitizeRelationalState({ ...later, repair: { remaining: 8, relief: 1 } });
  assert.ok(corrupt.repair.remaining <= later.strain && corrupt.repair.relief < 1);
  assert.ok(Number.isFinite(fire(corrupt, 'restitution', 28 * day).strain));
});

test('both trace revisions use their own personality and rupture rules, including controls', () => {
  const input = inputFor([event], 'reactive');
  const old = advance(input, true);
  assert.equal(old.evaluations[0].effectiveControl, undefined);
  assert.equal(old.runtime.relations.p.repair, undefined);
  assert.deepEqual(old.evaluations[0].deltas, evaluate(dims).deltas);
  const archive = { format: LEGACY_TRACE_FORMAT, frames: [{ source: 'report', input, expected: old }] };
  assert.deepEqual(verifyTrace(archive)[0], old);
  assert.deepEqual(withoutInputs(archive.frames[0], 99, archive.format), old);
  assert.throws(() => verifyTrace({ ...archive, format: TRACE_FORMAT }), /mismatch/);
  input.inputs = [{ ...event, regulation: regulate('distraction') }];
  assert.throws(() => verifyTrace(archive), /invalid replay input/);
});

test('4.1 redacted traces reproduce event-local strategy and later repair across storage', () => {
  const cfg = resolveConfig({ traceEnabled: true });
  const store = new TraceStore();
  let state = defaultAgentState('main', cfg);
  const start = state.core.affectAt;
  for (const [i, type] of ['breach', 'apology', 'restitution', 'followThrough'].entries()) {
    const item = { kind: 'relationEvent', partnerId: 'private-test', type };
    if (!i) Object.assign(item, { appraisal: dims, regulation: regulate('distraction') });
    const turn = applyTurn(state, cfg, start + i * day, [item]);
    state = JSON.parse(JSON.stringify(turn.state));
    store.record('main', 'report', turn);
  }
  const archive = store.read('main');
  assert.doesNotMatch(JSON.stringify(archive), /private-test/);
  assert.equal(archive.format, TRACE_FORMAT);
  const frames = verifyTrace(archive);
  assert.equal(frames[0].evaluations[0].regulation.strategy, 'distraction');
  assert.ok(frames[2].output.relation.strain < frames[1].output.relation.strain);
  archive.frames[0].expected.evaluations[0].effectiveControl = 0;
  assert.throws(() => verifyTrace(archive), /mismatch/);
});
