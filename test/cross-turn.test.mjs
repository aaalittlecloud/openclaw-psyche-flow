import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coreConfigFor, step, initialState,
} from '../src/core/index.ts';
import {
  adapt, advance, emptyBridgeRuntime, initialCoreState,
} from '../src/bridge/index.ts';
import { SUPPORT_BUFFER_HALFLIFE_HOURS } from '../src/bridge/relation.ts';
import { buildInjection } from '../src/injection.ts';

const cfg = coreConfigFor('balanced');

/* ------------------------------------------- core: recovery geometry */

test('affectRecovery lowers only elevated unpleasant emotions and lifts mood', () => {
  const t0 = 0;
  const cfgBalanced = cfg;
  const stressed = step(initialState(cfgBalanced, t0), t0, cfgBalanced, [
    { kind: 'affect', emotion: 'sadness', magnitude: 0.8 },
  ]);
  const control = step(stressed.state, t0 + 3_600_000, cfgBalanced, []);
  const recovered = step(stressed.state, t0 + 3_600_000, cfgBalanced, [
    { kind: 'affectRecovery', strength: 0.7 },
  ]);
  assert.ok(recovered.state.logits.sadness < control.state.logits.sadness, 'negative response contracted');
  assert.ok(recovered.intensities.sadness < control.intensities.sadness, 'intensity follows');
  assert.equal(recovered.state.logits.joy, control.state.logits.joy, 'positive emotion untouched');
  assert.ok(recovered.state.drift >= control.state.drift, 'relief is mood-congruent');
});

test('reappraisal gate alone has no state write; recovery event is the cross-turn path', () => {
  const t0 = 0;
  const stressed = step(initialState(cfg, t0), t0, cfg, [
    { kind: 'affect', emotion: 'anger', magnitude: 0.7 },
  ]);
  const gated = step(stressed.state, t0 + 1, cfg, [{ kind: 'reappraisal', strength: 1 }]);
  const control = step(stressed.state, t0 + 1, cfg, []);
  assert.equal(gated.state.logits.anger, control.state.logits.anger, 'gate without a pulse is inert');
});

/* ------------------------------------------- bridge: cross-turn reappraisal */

test('a separate psyche_regulation call still lowers the mood it targets', () => {
  const t0 = 0;
  const t1 = t0 + 60_000;
  const stressed = advance({
    core: initialCoreState(cfg, t0), runtime: emptyBridgeRuntime(), config: cfg,
    inputs: [{ kind: 'affectDelta', at: t0, deltas: { sadness: 0.8 }, source: 'self' }],
    now: t0, localHour: 12,
  });
  const control = advance({
    core: stressed.core, runtime: stressed.runtime, config: cfg,
    inputs: [], now: t1, localHour: 12,
  });
  const reappraised = advance({
    core: stressed.core, runtime: stressed.runtime, config: cfg,
    inputs: [{ kind: 'regulation', strategy: 'reappraisal', strength: 1 }],
    now: t1, localHour: 12,
  });
  assert.ok(
    reappraised.output.core.intensities.sadness < control.output.core.intensities.sadness,
    'late reappraisal changes the already-formed state',
  );
  assert.ok(reappraised.output.relation === null);
});

/* ------------------------------------------- bridge: persistent support buffer */

test('support reported earlier buffers stress reported in a later call', () => {
  const t0 = 0;
  const t1 = t0 + 60_000;
  const supported = adapt(
    [{ kind: 'relationEvent', partnerId: 'alice', type: 'support', intensity: 1 }],
    emptyBridgeRuntime(), { now: t0, localHour: 12 },
  );
  assert.ok(supported.runtime.supportBuffer > 0, 'support creates a lasting buffer');
  assert.ok(supported.events.some((e) => e.kind === 'affectRecovery'), 'fresh support eases formed stress');

  const stress = [{ kind: 'affectDelta', at: t1, deltas: { sadness: 0.8 }, source: 'self' }];
  const buffered = adapt(stress, supported.runtime, { now: t1, localHour: 12 });
  const bare = adapt(stress, emptyBridgeRuntime(), { now: t1, localHour: 12 });
  const sadnessOf = (r) => r.events.find((e) => e.kind === 'affectSet').deltas.sadness;
  assert.ok(sadnessOf(buffered) < sadnessOf(bare), 'later negative pulse is discounted');
  assert.ok(buffered.runtime.supportBuffer > 0, 'buffer survives the turn');
});

test('support buffer decays and never becomes a mood lift', () => {
  const t0 = 0;
  const supported = adapt(
    [{ kind: 'relationEvent', partnerId: 'alice', type: 'support', intensity: 1 }],
    emptyBridgeRuntime(), { now: t0, localHour: 12 },
  );
  const later = adapt([], supported.runtime, { now: t0 + 86_400_000, localHour: 12 });
  assert.ok(later.runtime.supportBuffer < supported.runtime.supportBuffer * 0.1, 'half-life decay');
  assert.ok(later.events.every((e) => e.kind !== 'affectRecovery'), 'passive time does not repeatedly ease mood');
  assert.ok(later.events.every((e) => e.kind !== 'affectSet'), 'support alone adds no positive affect');
});

test('support buffer decay is semigroup-exact across idle turns', () => {
  // The decayed value is persisted every turn; the anchor must advance with it.
  // Six 1-hour idle turns must equal one 6-hour idle turn (one half-life).
  const H = 3_600_000;
  const t0 = 0;
  const seed = adapt(
    [{ kind: 'relationEvent', partnerId: 'alice', type: 'support', intensity: 1 }],
    emptyBridgeRuntime(), { now: t0, localHour: 12 },
  );
  const start = seed.runtime.supportBuffer;

  let stepped = seed.runtime;
  for (let h = 1; h <= 6; h += 1) {
    stepped = adapt([], stepped, { now: t0 + h * H, localHour: 12 }).runtime;
  }
  const once = adapt([], seed.runtime, { now: t0 + 6 * H, localHour: 12 }).runtime;

  const expected = start * Math.exp(-Math.LN2 * 6 / SUPPORT_BUFFER_HALFLIFE_HOURS);
  assert.ok(Math.abs(stepped.supportBuffer - expected) < 1e-9,
    `six idle steps (${stepped.supportBuffer}) equal the exact half-life value (${expected})`);
  assert.ok(Math.abs(stepped.supportBuffer - once.supportBuffer) < 1e-9,
    'same elapsed time, same decay regardless of intermediate turns');
  assert.equal(stepped.supportAt, t0 + 6 * H, 'decay anchor advances to the current turn');
});

/* ------------------------------------------- injection: rule-first budget */

test('tight budget drops data and mood before behavior rules', () => {
  const out = buildInjection({
    guardText: `GUARD${'G'.repeat(145)}`, contextText: 'C'.repeat(200), eventsText: 'E'.repeat(200),
    scheduleText: 'S'.repeat(200), moodText: 'MOOD', frictionText: 'FRIC',
    instructionText: 'RULE-MUST-STAY', energyText: 'ENERGY', relationText: 'REL',
    modalityText: 'MOD', maxChars: 200,
  });
  assert.ok(out.includes('GUARD'), 'trust guard survives');
  assert.ok(out.includes('RULE-MUST-STAY'), 'behavior rule survives');
  assert.ok(!out.includes('MOOD'), 'a number is dropped before a rule');
  assert.ok(!out.includes('FRIC'));
  assert.ok(!out.includes('ENERGY'), 'style guidance is dropped before a rule');
  assert.ok([...out].length <= 200);
});

test('irreducible guard + rules fail closed instead of being truncated', () => {
  const out = buildInjection({
    guardText: 'G'.repeat(200), contextText: '', eventsText: '', scheduleText: '',
    moodText: '', frictionText: '', instructionText: 'RULE', maxChars: 200,
  });
  assert.equal(out, '');
});
