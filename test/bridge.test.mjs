import test from 'node:test';
import assert from 'node:assert/strict';
import {
  repeatDiscountFactor,
  phaseDelta, maskingOf, adapt,
  activityPlan, isCueOnset,
  CBT_NADIR_HOUR, ZEITGEBER_WEIGHT, REPEAT_DISCOUNT_RHO, REAPPRAISAL_RECOVERY_FRACTION,
  MAX_PHASE_OFFSET_HOURS,
  emptyBridgeRuntime, sanitizeBridgeRuntime, toCoreState, initialCoreState,
  advance,
} from '../src/bridge/index.ts';
import { coreConfigFor, mergeCoreConfig } from '../src/core/index.ts';

const cfg = coreConfigFor('balanced');
const DAY_MS = 86_400_000;

/* ------------------------------------------------ GATE 2: repeat-report de-duplication */
test('repeat discount decays by rho^(n-1)', () => {
  assert.equal(repeatDiscountFactor(1), 1);
  assert.ok(Math.abs(repeatDiscountFactor(2) - REPEAT_DISCOUNT_RHO) < 1e-9);
  assert.ok(repeatDiscountFactor(3) < repeatDiscountFactor(2));
});

function joyDeltaOf(events, fallback) {
  const set = events.find((e) => e.kind === 'affectSet' && e.deltas && e.deltas.joy !== undefined);
  return set ? set.deltas.joy : fallback;
}

test('adapt: introducing a new emotion exempts the first mixed report', () => {
  const records = { joy: { at: 0, count: 5 } };
  const ctx = { now: 1000, localHour: 12 };
  const single = adapt([{ kind: 'affectDelta', at: 1000, deltas: { joy: 1 }, source: 'self' }], { ...emptyBridgeRuntime(), habituation: records }, ctx);
  const varied = adapt([{ kind: 'affectDelta', at: 1000, deltas: { joy: 1, trust: 1 }, source: 'self' }], { ...emptyBridgeRuntime(), habituation: records }, ctx);
  assert.ok(joyDeltaOf(single.events, 0) < joyDeltaOf(varied.events, 0), 'single emotion is damped, varied is not');
  assert.equal(joyDeltaOf(varied.events, 0), 1);
});

test('a repeated pair is discounted across reloads, while a reversal gets full weight', () => {
  const report = (runtime, now, deltas) => adapt(
    [{ kind: 'affectDelta', at: now, deltas, source: 'self' }], runtime, { now, localHour: 12 },
  );
  const first = report(emptyBridgeRuntime(0), 0, { joy: 1, trust: 0.5 });
  const second = report(sanitizeBridgeRuntime(first.runtime), 1, { trust: 0.5, joy: 1 });
  assert.equal(joyDeltaOf(second.events, 0), REPEAT_DISCOUNT_RHO);
  const reversed = report(sanitizeBridgeRuntime(second.runtime), 2, { joy: -1 });
  assert.equal(joyDeltaOf(reversed.events, 0), -1);
  assert.equal(reversed.runtime.habituation.joy.count, 1);
});

test('cron and host outcomes do not suppress or unmute self-reports', () => {
  const delta = (source) => ({ kind: 'affectDelta', source, at: 1000, deltas: { joy: 1 } });
  const ctx = { now: 1000, localHour: 12 };
  const first = adapt([delta('self')], emptyBridgeRuntime(0), ctx);
  const others = adapt([delta('cron'), delta('host')], first.runtime, ctx);
  assert.deepEqual(others.events.map((e) => e.deltas.joy), [1, 1]);
  const again = adapt([delta('self')], sanitizeBridgeRuntime(others.runtime), ctx);
  assert.equal(joyDeltaOf(again.events, 0), REPEAT_DISCOUNT_RHO);
});

test('100 repeated mixed reports stay below saturation and respond to relief', () => {
  let core = initialCoreState(cfg, 0);
  let runtime = emptyBridgeRuntime(0);
  let peak = 0;
  let beforeRelief;
  for (let i = 1; i <= 101; i++) {
    const now = i * 30_000;
    const deltas = i <= 100 ? { sadness: 0.3, fear: 0.2 } : { sadness: -0.5 };
    const result = advance({ core, runtime, now, config: cfg, localHour: 12,
      inputs: [{ kind: 'affectDelta', source: 'self', at: now, deltas }],
    });
    core = result.core;
    runtime = sanitizeBridgeRuntime(result.runtime);
    const { sadness, fear } = result.output.core.intensities;
    peak = Math.max(peak, sadness, fear);
    if (i === 100) beforeRelief = sadness;
    if (i === 101) assert.ok(sadness < beforeRelief - 0.05, 'reversal remains effective');
  }
  assert.ok(peak < 0.95, 'no saturation in the balanced fixture');
});

test('adapt: de-duplication window resets after expiry', () => {
  const runtime = { ...emptyBridgeRuntime(), habituation: { joy: { at: 0, count: 9 } } };
  const late = adapt([{ kind: 'affectDelta', at: 3 * 60 * 60 * 1000 + 1, deltas: { joy: 1 }, source: 'self' }], runtime, { now: 3 * 60 * 60 * 1000 + 1, localHour: 12 });
  assert.equal(joyDeltaOf(late.events, 0), 1);
  assert.equal(late.runtime.habituation.joy.count, 1);
});

/* ------------------------------------------------ GATE 3: time dual channel */
test('PRC: before nadir delays (+), after advances (-), light > social', () => {
  const before = phaseDelta('light', 1, (CBT_NADIR_HOUR - 3 + 24) % 24);
  const after = phaseDelta('light', 1, (CBT_NADIR_HOUR + 3) % 24);
  assert.ok(before > 0, 'before nadir -> positive delay');
  assert.ok(after < 0, 'after nadir -> negative advance');
  assert.ok(phaseDelta('light', 1, 2) > phaseDelta('social', 1, 2));
});

test('PRC reference is endogenous: a phase shift moves the nadir with the clock', () => {
  // At wall-clock 08:00 the unshifted clock is after nadir → advance (−).
  const hour = CBT_NADIR_HOUR + 3;
  const unshifted = phaseDelta('light', 1, hour, 0);
  assert.ok(unshifted < 0, 'after the unshifted nadir → advance');
  // A +6h phase delay puts the endogenous nadir at 11:00, so 08:00 is now
  // BEFORE it → delay (+). The reference follows the accumulated phase.
  const shifted = phaseDelta('light', 1, hour, 6);
  assert.ok(shifted > 0, 'after shifting the clock, the same cue delays instead');
  // At the shifted nadir itself the effect is exactly zero.
  assert.equal(phaseDelta('light', 1, CBT_NADIR_HOUR + 6, 6), 0);
});

test('masking is display-only negative correction, light strongest, social zero', () => {
  assert.ok(maskingOf('light', 1) < 0);
  assert.ok(maskingOf('light', 1) < maskingOf('meal', 1));
  assert.equal(maskingOf('social', 1), 0);
});

/* ------------------------------------------------ runtime sanitize */
test('sanitizeBridgeRuntime clamps phase and filters records', () => {
  const habituation = JSON.parse('{"joy":{"at":1,"count":2},"__proto__":{"at":1,"count":1}}');
  const s = sanitizeBridgeRuntime({ phaseOffset: 999, habituation });
  assert.equal(s.phaseOffset, MAX_PHASE_OFFSET_HOURS, 'sanitizer uses the same bound as the PRC');
  assert.equal(sanitizeBridgeRuntime({ phaseOffset: -999 }).phaseOffset, -MAX_PHASE_OFFSET_HOURS);
  assert.ok(s.habituation.joy);
  assert.equal(Object.hasOwn(s.habituation, '__proto__'), false, 'proto key filtered');
  const blank = sanitizeBridgeRuntime(null);
  const fresh = emptyBridgeRuntime();
  assert.deepEqual(
    { ...blank, phaseAt: 0, supportAt: 0, loadAt: 0 },
    { ...fresh, phaseAt: 0, supportAt: 0, loadAt: 0 },
    'empty runtime matches a fresh one apart from clock anchors',
  );
});

test('cueAt ledger drops stale entries and caps its size', () => {
  const now = Date.now();
  const day = 86_400_000;
  const fresh = Object.fromEntries(
    Array.from({ length: 70 }, (_, i) => [`cue-${i}`, now - i * 1000]),
  );
  const s = sanitizeBridgeRuntime({
    cueAt: {
      ...fresh,
      ancient: now - 2 * day,
      future: now + 60_000,
      bad: 'not-a-number',
    },
  });
  const keys = Object.keys(s.cueAt);
  assert.equal(Object.hasOwn(s.cueAt, 'ancient'), false, 'older than one cue window is dropped');
  assert.equal(Object.hasOwn(s.cueAt, 'bad'), false, 'non-numeric is dropped');
  assert.equal(keys.length, 64, 'ledger capped at 64 entries');
  assert.equal(Object.hasOwn(s.cueAt, 'future'), true, 'future-dated entry survives clock skew');
  assert.equal(Object.hasOwn(s.cueAt, 'cue-0'), true, 'newest entries kept');
});

/* ------------------------------------------------ adapt orchestration */
test('adapt: affectDelta input produces one affectSet event', () => {
  const r = adapt([{ kind: 'affectDelta', at: 0, deltas: { joy: 0.9 }, source: 'self' }], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].kind, 'affectSet');
  assert.equal(r.regulation, null);
  assert.equal(r.masking, 0);
});

test('adapt: sleepState -> sleepTarget mode event, no phase/masking', () => {
  const r = adapt([{ kind: 'sleepState', at: 0, mode: 'asleep' }], emptyBridgeRuntime(), { now: 0, localHour: 22 });
  assert.ok(r.events.some((e) => e.kind === 'sleepTarget' && e.mode === 'asleep'));
  assert.equal(r.runtime.phaseOffset, 0, 'sleep is not an entraining cue');
  assert.equal(r.masking, 0, 'sleep is not a masking stimulus');
});

test('adapt: light zeitgeber accumulates phase and masking but emits no affect', () => {
  const r = adapt([{ kind: 'zeitgeber', at: 0, type: 'light', intensity: 1 }], emptyBridgeRuntime(), { now: 0, localHour: 2 });
  assert.ok(r.runtime.phaseOffset > 0, 'phase advanced from baseline');
  assert.ok(r.masking < 0);
  assert.ok(r.events.every((e) => e.kind !== 'affectSet'));
});

test('adapt: suppression is expression-only; reappraisal gates same-turn pulses', () => {
  const sup = adapt([{ kind: 'regulation', strategy: 'suppression' }], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  assert.equal(sup.events.length, 0, 'response-focused suppression never enters the core');
  assert.equal(sup.regulation, 'suppression');

  const reap = adapt([
    { kind: 'affectDelta', at: 0, deltas: { sadness: 0.5 }, source: 'self' },
    { kind: 'regulation', strategy: 'reappraisal', strength: 0.4 },
  ], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  assert.ok(reap.events.some((e) => e.kind === 'reappraisal' && Math.abs(e.strength - 0.4) < 1e-9), 'antecedent reappraisal gates this turn');
  assert.ok(!reap.events.some((e) => e.kind === 'affectRecovery'), 'no same-turn impulse -> no double attenuation');
  assert.equal(reap.regulation, 'reappraisal');
});

test('adapt: reappraisal without same-turn pulses relaxes the formed response', () => {
  const reap = adapt([{ kind: 'regulation', strategy: 'reappraisal', strength: 0.4 }], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  const rec = reap.events.find((e) => e.kind === 'affectRecovery');
  assert.ok(rec, 'a separate tool call has a real core effect');
  assert.ok(Math.abs(rec.strength - 0.4 * REAPPRAISAL_RECOVERY_FRACTION) < 1e-9);
  assert.ok(!reap.events.some((e) => e.kind === 'reappraisal'), 'there is no same-turn pulse to gate');
});

test('adapt: dose maps signed sleep to sleepDose / sleepRelief', () => {
  const r = adapt([
    { kind: 'dose', at: 0, sleep: 5 },
    { kind: 'dose', at: 0, sleep: -3 },
  ], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  assert.ok(r.events.some((e) => e.kind === 'sleepDose' && e.points === 5));
  assert.ok(r.events.some((e) => e.kind === 'sleepRelief' && e.points === 3));
});

test('adapt: output becomes one abstract outputDose event; core never sees counts', () => {
  const rates = {
    sleep: { textPerChar: 0.02, voicePerChar: 0.035, stickerPerItem: 0.01, mediaPerItem: 0.5 },
    friction: { textPerChar: 0.05, voicePerChar: 0.08, stickerPerItem: 0.02, mediaPerItem: 1 },
  };
  const r = adapt(
    [{ kind: 'output', runId: 'r1', text: 10, voice: 0, sticker: 1, media: 0 }],
    emptyBridgeRuntime(), { now: 0, localHour: 12, outputRates: rates },
  );
  const dose = r.events.find((e) => e.kind === 'outputDose');
  assert.ok(dose, 'output counts become one abstract dose event');
  assert.ok(Math.abs(dose.sleep - (10 * 0.02 + 1 * 0.01)) < 1e-9);
  assert.ok(Math.abs(dose.friction - (10 * 0.05 + 1 * 0.02)) < 1e-9);
  assert.ok(!r.events.some((e) => e.kind === 'outputs'), 'no host counts reach the core');
});

test('adapt: outputDose uses default host rates when none supplied', () => {
  const r = adapt([{ kind: 'output', runId: 'r1', text: 100, voice: 0, sticker: 0, media: 0 }], emptyBridgeRuntime(), { now: 0, localHour: 12 });
  const dose = r.events.find((e) => e.kind === 'outputDose');
  assert.ok(dose && dose.sleep > 0 && dose.friction > 0);
});

/* ------------------------------------------------ facade: single step + freeze */
test('facade.advance runs once: masking changes display only, not S', () => {
  const t0 = 0;
  const core = initialCoreState(cfg, t0);
  const rt = emptyBridgeRuntime();
  const dry = advance({ core, runtime: rt, config: cfg, inputs: [], now: t0, localHour: 12 });
  const lit = advance({
    core, runtime: rt, config: cfg,
    inputs: [{ kind: 'zeitgeber', at: t0, type: 'light', intensity: 1 }],
    now: t0, localHour: 12,
  });
  assert.equal(lit.core.S, dry.core.S, 'homeostatic S untouched by masking');
  assert.ok(lit.output.displaySleepiness <= dry.output.displaySleepiness, 'light lowers displayed sleepiness');
  assert.ok(Object.isFrozen(lit.output));
});

test('activityPlan: observable activity maps to lawful channels, rest never reverses S', () => {
  const sleep = activityPlan('sleep', 1);
  assert.equal(sleep.sleepMode, 'asleep');
  assert.equal(sleep.zeitgeber, null);

  const work = activityPlan('work', 1);
  assert.equal(work.sleepMode, null);
  assert.ok(work.tauWakeFactor < 1, 'work shortens tauWake -> faster rise');

  const rest = activityPlan('rest', 1);
  assert.equal(rest.sleepMode, null);
  assert.ok(rest.tauWakeFactor > 1, 'rest lengthens tauWake -> slower rise');
  assert.ok(rest.tauWakeFactor > 0, 'factor stays positive: awake S never reverses');

  assert.equal(activityPlan('meal', 1).zeitgeber, 'meal');
  assert.equal(activityPlan('social', 1).zeitgeber, 'social');
  assert.equal(activityPlan('exercise', 1).zeitgeber, 'exercise');
  assert.equal(activityPlan('light', 1).zeitgeber, 'light');
  assert.equal(activityPlan('screen', 1).zeitgeber, null);
  assert.equal(activityPlan('work', 0).tauWakeFactor, 1, 'zero intensity = baseline');
  assert.equal(isCueOnset('12:00', 12.2), true);
  assert.equal(isCueOnset('12:00', 14), false, 'cue fires only at onset');
});

test('facade.advance: awake activity modulates ONE drift law, never an additive dose', () => {
  const t0 = 0;
  const H = 3_600_000;
  const core = { ...initialCoreState(cfg, t0), S: 40 };
  const base = { core, runtime: emptyBridgeRuntime(), config: cfg, now: t0 + 3 * H, localHour: 12 };
  const idle = advance(base);
  const busy = advance({ ...base, plan: activityPlan('work', 1) });
  const calm = advance({ ...base, plan: activityPlan('rest', 1) });
  const asleep = advance({ ...base, plan: activityPlan('sleep', 1) });
  assert.ok(busy.core.S > idle.core.S, 'work raises S faster via shorter tauWake');
  assert.ok(calm.core.S < idle.core.S, 'rest raises S slower via longer tauWake');
  assert.ok(calm.core.S > core.S, 'awake S ALWAYS rises, even during rest');
  assert.ok(asleep.core.S < core.S, 'only sleep recovers S');
  assert.ok(busy.core.S <= cfg.sleep.ceiling && calm.core.S <= cfg.sleep.ceiling);
  assert.equal(Object.keys(core).includes('activityRate'), false);
});

test('facade.advance: sleep kind selects mode without any title text', () => {
  const t0 = 0;
  const H = 3_600_000;
  const core = { ...initialCoreState(cfg, t0), S: 80 };
  const s = advance({
    core, runtime: emptyBridgeRuntime(), config: cfg, now: t0 + 2 * H, localHour: 23,
    plan: activityPlan('sleep', 1),
  });
  assert.ok(s.core.S < core.S, 'sleep recovers S from the declared kind alone');
});

test('facade.advance: an entraining cue fires once per slot per day', () => {
  const t0 = 0;
  const H = 3_600_000;
  const base = {
    core: initialCoreState(cfg, t0), runtime: emptyBridgeRuntime(), config: cfg,
    localHour: 2, plan: activityPlan('light', 1), cueOnset: true, cueKey: 'morning-light',
  };
  const first = advance({ ...base, now: t0 });
  assert.ok(Math.abs(first.runtime.phaseOffset) > 0, 'first onset shifts phase');
  assert.equal(first.runtime.cueAt['morning-light'], t0, 'cue recorded in ledger');
  // Same slot, later turn in the onset window: ledger blocks a second PRC.
  const second = advance({ ...base, now: t0 + 20 * 60_000, runtime: first.runtime });
  assert.ok(Math.abs(second.runtime.phaseOffset) <= Math.abs(first.runtime.phaseOffset),
    'no double phase shift (homeostasis may only decay the offset)');
  // A different day re-arms the same cue.
  const nextDay = advance({ ...base, now: t0 + DAY_MS, runtime: second.runtime });
  assert.ok(Math.abs(nextDay.runtime.phaseOffset) > Math.abs(first.runtime.phaseOffset), 'next day cue fires again');
  // No slot id -> no ledger -> cue cannot be distinguished, so it is skipped.
  const skipped = advance({ ...base, now: t0, cueKey: undefined });
  assert.equal(skipped.runtime.phaseOffset, 0, 'cue without a stable key is skipped');
});

test('facade.advance: quiet-rest drift is gated by activity on a config copy', () => {
  const t0 = 0;
  const H = 3_600_000;
  const slow = mergeCoreConfig(cfg, { affect: { driftPerHour: 0.2 } });
  const core = initialCoreState(slow, t0);
  const base = { core, runtime: emptyBridgeRuntime(), config: slow, now: t0 + H, localHour: 2 };
  const rest = advance({ ...base, plan: activityPlan('rest', 1) });
  const work = advance({ ...base, plan: activityPlan('work', 1) });
  assert.ok(rest.core.drift < work.core.drift, 'rest decays faster than engaged work');
  assert.equal(slow.affect.driftPerHour, 0.2, 'the shared config is never mutated');
});

test('facade.advance: accumulated phase decays toward zero between cues', () => {
  const t0 = 0;
  const H = 3_600_000;
  const rt = { ...emptyBridgeRuntime(t0), phaseOffset: 2 };
  const later = advance({
    core: initialCoreState(cfg, t0), runtime: rt, config: cfg,
    now: t0 + 48 * H, localHour: 2,
  });
  assert.ok(later.runtime.phaseOffset > 0 && later.runtime.phaseOffset < 2,
    'phase relaxes toward zero without overshooting');
  assert.equal(later.runtime.phaseAt, t0 + 48 * H, 'decay anchor advances');
});

test('facade.advance: phase shift moves alerting peak on a copy, config unchanged', () => {
  const t0 = 0;
  const core = initialCoreState(cfg, t0);
  const rt = emptyBridgeRuntime();
  const basePeak = cfg.sleep.alertPeakHour;
  advance({
    core, runtime: rt, config: cfg,
    inputs: [{ kind: 'zeitgeber', at: t0, type: 'light', intensity: 1 }],
    now: t0, localHour: 2,
  });
  assert.equal(cfg.sleep.alertPeakHour, basePeak, 'input config never mutated');
});

test('facade.advance: sleep slot suppresses sleepRelief so τs owns recovery', () => {
  const t0 = 0;
  // Start with elevated S so relief has room to act.
  const core = { ...initialCoreState(cfg, t0), S: 80 };
  const base = { core, runtime: emptyBridgeRuntime(), config: cfg, now: t0, localHour: 22 };
  const awake = advance({ ...base, inputs: [{ kind: 'dose', at: t0, sleep: -30 }] });
  const asleep = advance({ ...base, inputs: [
    { kind: 'sleepState', at: t0, mode: 'asleep' },
    { kind: 'dose', at: t0, sleep: -30 },
  ] });
  // Awake: the negative dose relieves S; asleep: it is dropped, so S stays higher.
  assert.ok(asleep.core.S > awake.core.S, 'sleepRelief must not double-count τs recovery');
  // Positive pressure is allowed during sleep.
  const disturbed = advance({ ...base, inputs: [
    { kind: 'sleepState', at: t0, mode: 'asleep' },
    { kind: 'dose', at: t0, sleep: 10 },
  ] });
  assert.ok(disturbed.core.S >= asleep.core.S - 1e-9, 'positive pressure applies while asleep');
});

test('facade.advance: one affect input changes intensities', () => {
  const t0 = 0;
  const core = initialCoreState(cfg, t0);
  const before = advance({ core, runtime: emptyBridgeRuntime(), config: cfg, inputs: [], now: t0, localHour: 12 });
  const after = advance({
    core, runtime: emptyBridgeRuntime(), config: cfg,
    inputs: [{ kind: 'affectDelta', at: t0, deltas: { joy: 0.9 }, source: 'self' }],
    now: t0, localHour: 12,
  });
  assert.ok(after.output.core.intensities.joy > before.output.core.intensities.joy);
  assert.ok(after.output.core.applied >= 1);
});

test('facade.advance forwards localHour so circadian sleepiness varies', () => {
  const t0 = 0;
  const core = { ...initialCoreState(cfg, t0), S: 50 };
  const at = (localHour) => advance({ core, runtime: emptyBridgeRuntime(), config: cfg, inputs: [], now: t0, localHour }).output.core.sleepiness;
  const spread = Math.max(...[2, 6, 12, 18, 23].map(at)) - Math.min(...[2, 6, 12, 18, 23].map(at));
  assert.ok(spread > 5, `facade circadian term must vary with hour, got spread ${spread}`);
});
