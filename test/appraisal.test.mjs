import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluate,
  readAppraisal,
  advance,
  emptyBridgeRuntime,
  gateRelations,
  evolveRelation,
  sanitizeBridgeRuntime,
  upsertRelation,
  expressionFor,
  MAX_PARTNERS,
  RELATION_EVENTS,
} from '../src/bridge/index.ts';
import { initialState, coreConfigFor } from '../src/core/index.ts';
import { resolveConfig } from '../src/config.ts';
import { applyTurn } from '../src/turn.ts';
import { defaultAgentState } from '../src/state.ts';
import { TraceStore } from '../src/trace-store.ts';
import { verifyTrace } from '../src/trace.ts';
import { relationshipDemo } from '../website/lab/demo.mjs';

const day = 86_400_000;
const dims = {
  goalImpact: -0.8,
  relevance: 1,
  certainty: 0.8,
  control: 0.3,
  agency: 'other',
  unexpectedness: 0,
};
const pulse = (over = {}) => evaluate({ ...dims, ...over }).deltas;
const fire = (relations, eventType, now = 0, over = {}) =>
  gateRelations([{ op: 'event', partnerId: 'a', eventType, ...over }], relations, 'a', now);
const partner = (over) => upsertRelation({}, { partnerId: 'a', closeness: 0.8, ...over }, 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b);

test('identical obstruction can produce distinct threat, loss and blame profiles', () => {
  const threat = pulse({ certainty: 0.1 }),
    loss = pulse({ certainty: 0.95, control: 0 }),
    blame = pulse({ control: 0.9 });
  assert.ok(threat.fear > threat.sadness && threat.fear > threat.anger);
  assert.ok(loss.sadness > loss.fear && loss.sadness > loss.anger);
  assert.ok(blame.anger > blame.sadness && blame.anger > blame.fear);
  assert.equal(pulse({ agency: 'unknown' }).anger, undefined);
  assert.equal(pulse({ agency: 'self' }).anger, undefined);
  assert.equal(pulse({ agency: 'circumstance' }).anger, undefined);
  assert.ok(pulse({ goalImpact: 1, certainty: 1 }).joy > 0);
  assert.ok(pulse({ goalImpact: 1, certainty: 0 }).anticipation > 0);
  assert.deepEqual(pulse({ relevance: 0, unexpectedness: 1 }), {});
  assert.deepEqual(Object.keys(pulse({ goalImpact: 0, unexpectedness: 1 })), ['surprise']);
});

test('factorial grid has bounded finite candidates and monotone uncertainty and control effects', () => {
  for (const agency of ['self', 'other', 'circumstance', 'unknown']) {
    for (const goalImpact of [-1, -0.5, 0, 0.5, 1]) {
      for (const relevance of [0, 0.5, 1]) {
        for (let c = 0; c <= 10; c++) {
          let lastFear = 1,
            lastSadness = 1;
          for (let u = 0; u <= 10; u++) {
            const d = evaluate(
              { agency, goalImpact, relevance, certainty: c / 10, control: u / 10, unexpectedness: 0.6 },
              1,
              2.61,
            ).deltas;
            for (const v of Object.values(d)) assert.ok(Number.isFinite(v) && v > 0 && v <= 1);
            assert.ok((d.fear ?? 0) <= lastFear && (d.sadness ?? 0) <= lastSadness);
            lastFear = d.fear ?? 0;
            lastSadness = d.sadness ?? 0;
            if (c > 0)
              assert.ok(
                (pulse({ certainty: c / 10, control: u / 10 }).fear ?? 0) <=
                  pulse({ certainty: (c - 1) / 10, control: u / 10 }).fear,
              );
          }
        }
      }
    }
  }
});

test('sanitization accepts only the closed appraisal dimensions', () => {
  const parsed = readAppraisal({ ...dims, label: 'private', note: 'ignored' });
  assert.deepEqual(parsed, dims);
  for (const bad of [NaN, Infinity, '0.7', false, null, undefined, -1, 1.1]) {
    assert.equal(readAppraisal({ ...dims, certainty: bad }), null);
  }
  assert.equal(readAppraisal({ ...dims, agency: 'evil' }), null);
});

test('appraised impulses travel through repeat discount, personality, support, and the global cap', () => {
  const input = { kind: 'appraisal', appraisal: { ...dims, unexpectedness: 1 } };
  const run = (profile, rt = emptyBridgeRuntime(0)) => {
    const config = coreConfigFor(profile);
    return advance({
      config,
      core: initialState(config, 0),
      runtime: rt,
      inputs: [input],
      now: 0,
      localHour: 12,
    });
  };
  const first = run('balanced');
  assert.equal(first.output.core.applied, 3);
  assert.equal(first.output.core.ignored, 1);
  const sadness = (r) => r.events.find((e) => e.kind === 'affectSet').deltas.sadness;
  near(sadness(run('balanced', first.runtime)), sadness(first) * 0.6);
  near(sadness(run('balanced', { ...emptyBridgeRuntime(0), supportBuffer: 0.4 })), sadness(first) * 0.6);
  const high = run('reactive'),
    low = run('resilient');
  assert.ok(high.evaluations[0].effectiveControl < low.evaluations[0].effectiveControl);
  assert.ok(sadness(high) > sadness(low));
  assert.ok(high.output.core.intensities.sadness > low.output.core.intensities.sadness);
});

test('a supplied appraisal replaces a threat prior, reads history first, and changes learning', () => {
  const base = partner({ trust: 0.8 });
  const observed = fire(base, 'breach', 0, { appraisal: dims });
  assert.equal(observed.evaluations.length, 1);
  assert.equal(observed.evaluations[0].threatGain, 1);
  assert.deepEqual(observed.deltas, pulse());
  const lessBlame = fire(base, 'breach', 0, { appraisal: { ...dims, agency: 'circumstance' } });
  assert.ok(lessBlame.relations.a.trust > observed.relations.a.trust);
  const later = fire(observed.relations, 'conflict', day, { appraisal: dims });
  assert.ok(later.deltas.fear > observed.deltas.fear);
  assert.equal(base.a.trust, 0.8);
  const neutral = fire(base, 'conflict', 0, { appraisal: { ...dims, relevance: 0 } });
  assert.deepEqual(neutral.deltas, {});
  assert.equal(neutral.relations.a.strain, 0);
  assert.equal(fire(base, 'conflict').relations.a.trust, base.a.trust);
});

test('apologies lower tension once; repair and affection have distinct effects', () => {
  const initial = partner({ trust: 0.8 });
  const hurt = fire(initial, 'breach').relations;
  const apology = fire(hurt, 'apology').relations;
  const repeated = fire(apology, 'apology').relations;
  assert.ok(hurt.a.trust < initial.a.trust);
  assert.equal(apology.a.trust, hurt.a.trust);
  assert.ok(apology.a.strain < hurt.a.strain);
  assert.equal(repeated.a.strain, apology.a.strain);
  assert.equal(fire(apology, 'affection').relations.a.trust, apology.a.trust);
  const kept = fire(repeated, 'followThrough').relations;
  assert.ok(kept.a.trust > repeated.a.trust && kept.a.trust < initial.a.trust);
  assert.ok(kept.a.strain < repeated.a.strain);
  assert.ok(fire(hurt, 'support').supportGain < fire(initial, 'support').supportGain);
  assert.equal(expressionFor(hurt.a).inclusive, false);
});

test('inactivity is independent of stepping frequency and never restores lost trust', () => {
  const original = partner({ trust: 0.23, strain: 0.8 }).a;
  const direct = evolveRelation(original, 134 * day);
  near(direct.closeness, 0.25 + (0.8 - 0.25) / 2);
  near(direct.trust, 0.23);
  near(evolveRelation(original, 14 * day).strain, 0.4);
  near(evolveRelation(original, 14 * day).closeness, 0.8);
  let r = original;
  for (let i = 1; i <= 134; i++) r = evolveRelation(r, i * day);
  near(r.closeness, direct.closeness);
  near(r.strain, direct.strain);
  assert.deepEqual(evolveRelation(r, 3 * day), r);
  assert.equal(r.lastContactAt, 0);
  assert.equal(evolveRelation({ ...r, closeness: 0.05 }, 999 * day).closeness, 0.05);
});

test('older records migrate neutrally and partner histories stay separate across storage', () => {
  const v4 = {
    version: 4,
    relations: { a: { partnerId: 'a', label: 'friend', closeness: 0.7, lastContactAt: 100 } },
  };
  const rt = sanitizeBridgeRuntime(v4);
  assert.equal(rt.relations.a.trust, 0.5);
  assert.equal(rt.relations.a.strain, 0);
  assert.equal(rt.relations.a.evolvedAt, 100);
  const both = upsertRelation(rt.relations, { partnerId: 'b' }, 100);
  const result = fire(both, 'breach', 100);
  assert.deepEqual(result.relations.b, both.b);
  const restored = sanitizeBridgeRuntime(JSON.parse(JSON.stringify({ ...rt, relations: result.relations })));
  assert.deepEqual(restored.relations.a, result.relations.a);
  const selected = gateRelations([{ op: 'select', partnerId: 'a' }], restored.relations, 'b', day);
  assert.equal(selected.relations.a.lastContactAt, 100);
  assert.equal(selected.relations.a.interactions, 1);
});

test('all relationship updates stay bounded over 1000 events, capped partners and zero intensity', () => {
  let history = {};
  const none = fire(history, 'breach', 0, { intensity: 0 });
  assert.deepEqual(none.relations, {});
  for (let i = 0; i < 1000; i++) {
    history = fire(history, RELATION_EVENTS[i % RELATION_EVENTS.length], i * day).relations;
    for (const key of ['trust', 'strain', 'closeness']) assert.ok(history.a[key] >= 0 && history.a[key] <= 1);
  }
  const overflow = gateRelations(
    Array.from({ length: 80 }, (_, n) => ({ op: 'define', partnerId: 'p' + n })),
    {},
    null,
    0,
  );
  assert.equal(Object.keys(overflow.relations).length, MAX_PARTNERS);
  assert.ok(overflow.relations[overflow.activePartnerId]);
});

test('matched 180-day histories reproduce and diverge under a shared final appraisal', () => {
  const [repair, contact] = [true, false].map((flag) =>
    verifyTrace(JSON.parse(JSON.stringify(relationshipDemo('balanced', flag)))),
  );
  assert.equal(repair.length, 361);
  assert.deepEqual(repair.slice(0, 72), contact.slice(0, 72));
  assert.ok(repair.every((r, i) => r.core.S < 90 && r.core.S === contact[i].core.S));
  assert.ok(repair[1].core.S < repair[0].core.S && repair[2].core.S > repair[1].core.S);
  assert.equal(
    repair.at(-1).runtime.relations.P01.interactions,
    contact.at(-1).runtime.relations.P01.interactions,
  );
  assert.ok(repair.at(-1).output.relation.trust > contact.at(-1).output.relation.trust);
  assert.ok(repair.at(-1).evaluations[0].threatGain < contact.at(-1).evaluations[0].threatGain);
});

test('redacted social appraisal and passive change replay without raw ids', () => {
  const store = new TraceStore();
  const cfg = resolveConfig({ traceEnabled: true });
  let state = defaultAgentState('main', cfg);
  const start = state.core.affectAt;
  for (const [i, inputs] of [
    [0, [{ kind: 'relationEvent', partnerId: 'private-friend', type: 'breach', appraisal: dims }]],
    [40, []],
  ]) {
    const turn = applyTurn(state, cfg, start + i * day, inputs);
    store.record('main', 'report', turn);
    state = turn.state;
  }
  const trace = store.read('main');
  assert.doesNotMatch(JSON.stringify(trace), /private-friend/);
  assert.ok(verifyTrace(trace)[1].output.relation.strain < verifyTrace(trace)[0].output.relation.strain);
});
