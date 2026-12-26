import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activityPlan, isCueOnset, ACTIVITY_KINDS, DEFAULT_DRIFT_SLOPE_FACTOR,
} from '../src/bridge/activity.ts';
import { sanitizeScheduleItems } from '../src/schedule.ts';

test('activity kinds map to the three lawful channels, no invented rate', () => {
  assert.deepEqual(ACTIVITY_KINDS, [
    'sleep', 'rest', 'work', 'exercise', 'meal', 'social', 'light', 'screen',
  ]);
  assert.equal(activityPlan('sleep').sleepMode, 'asleep');
  assert.equal(activityPlan('sleep').zeitgeber, null);
  assert.ok(activityPlan('work').tauWakeFactor < 1, 'work shortens tauWake');
  assert.ok(activityPlan('rest').tauWakeFactor > 1, 'rest lengthens tauWake');
  assert.equal(activityPlan('meal').sleepMode, null);
  assert.equal(activityPlan('meal').zeitgeber, 'meal');
  assert.equal(activityPlan('social').zeitgeber, 'social');
  assert.equal(activityPlan('exercise').zeitgeber, 'exercise');
  assert.equal(activityPlan('light').zeitgeber, 'light');
  assert.equal(activityPlan('work').zeitgeber, null, 'work is not a time cue');
});

test('stimulationFactor gates the quiet-rest drift slope by activity', () => {
  assert.equal(activityPlan('rest').stimulationFactor, 1, 'rest carries the full lab slope');
  assert.equal(activityPlan('sleep').stimulationFactor, 0, 'sleep is not a waking drift slot');
  for (const kind of ['work', 'exercise', 'meal', 'social', 'light', 'screen']) {
    const p = activityPlan(kind);
    assert.ok(p.stimulationFactor > 0 && p.stimulationFactor < 1, `${kind}: engaged, not quiet rest`);
  }
  assert.ok(activityPlan('work', 0).stimulationFactor > activityPlan('work', 1).stimulationFactor,
    'higher load reduces the quiet-rest slope further');
});

test('unscheduled time carries no quiet-rest drift assumption', () => {
  assert.equal(DEFAULT_DRIFT_SLOPE_FACTOR, 0);
});

test('tauWake multiplier is bounded and intensity-scaled', () => {
  for (const k of ACTIVITY_KINDS) {
    const f0 = activityPlan(k, 0).tauWakeFactor;
    const f1 = activityPlan(k, 1).tauWakeFactor;
    assert.ok(f0 > 0 && f1 > 0, `${k}: factor stays positive`);
    assert.ok(f1 >= 0.4 && f1 <= 2, `${k}: bounded`);
    assert.equal(f0, 1, `${k}: zero intensity = baseline`);
  }
  // Pure zeitgebers (meal/light) carry no cognitive-load claim, so tauWake stays 1.
  for (const k of ['work', 'rest', 'exercise', 'social', 'screen']) {
    assert.notEqual(activityPlan(k, 1).tauWakeFactor, 1, `${k}: full intensity changes the rate`);
  }
  for (const k of ['meal', 'light', 'sleep']) {
    assert.equal(activityPlan(k, 1).tauWakeFactor, 1, `${k}: no load claim`);
  }
  assert.equal(activityPlan('work', 0).tauWakeFactor, 1);
});

test('cue onset is a narrow window at slot start', () => {
  assert.equal(isCueOnset('12:00', 12.1), true);
  assert.equal(isCueOnset('12:00', 12.8), false);
  assert.equal(isCueOnset('23:30', 23.6), true);
  assert.equal(isCueOnset('garbage', 12), false);
});

test('stored schedules without canonical kind are rejected', () => {
  const items = sanitizeScheduleItems([
    { title: 'Night sleep', start: '23:00', end: '07:00', weekday: 1, sleepinessRate: -0.6 },
    { title: 'Deep work', start: '09:00', end: '11:00', weekday: 1, sleepinessRate: 0.8 },
    { title: 'Idle', start: '11:00', end: '12:00', weekday: 1, sleepinessRate: 0 },
  ]);
  assert.deepEqual(items, []);
  assert.deepEqual(sanitizeScheduleItems([{ title: 'Old type', start: '09:00', end: '10:00', weekday: 1, type: 'work' }]), []);
});
