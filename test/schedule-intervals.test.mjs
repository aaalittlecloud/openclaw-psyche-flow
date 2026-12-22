import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';
import { currentActivity, applySchedule, upcoming } from '../src/schedule.ts';
import { mergeTemplateConfig, sanitizeScheduleState, scheduleFromConfig } from '../src/config-store.ts';
import { scheduleIntervals } from '../src/schedule-intervals.ts';
import { TraceStore } from '../src/trace-store.ts';
import { verifyTrace } from '../src/trace.ts';

const hour = 3600000;
const cfg = resolveConfig({ timezone: 'UTC', initialSleepiness: 50, traceEnabled: true });
const start = Date.UTC(2026, 0, 5, 22);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b);

test('a silent night includes wake, sleep and wake even with no midnight prompt', () => {
  const st = defaultAgentState('a', cfg, start);
  const end = start + 9 * hour;
  const turn = applyTurn(st, cfg, end, []);
  const { floor, ceiling, tauWake, tauSleep } = cfg.core.sleep;
  const wake = s => ceiling + (s - ceiling) * Math.exp(-1 / tauWake);
  near(turn.state.core.S, wake(floor + (wake(50) - floor) * Math.exp(-7 / tauSleep)));
  near(applyTurn(st, cfg, start + hour, []).state.core.S, wake(50));
  assert.deepEqual(turn.transition.input.intervals.map(i => i.asleep), [false, true, false]);
  const recorder = new TraceStore();
  recorder.record('a', 'prompt', turn);
  const trace = recorder.read('a');
  assert.doesNotMatch(JSON.stringify(trace), /"(Breakfast|Dinner|Sleep)"/);
  near(verifyTrace(trace)[0].core.S, turn.state.core.S);
  trace.frames[0].input.intervals[0].until = end;
  assert.throws(() => verifyTrace(trace), /invalid replay input/);
});

test('sleep and quiet drift are invariant to prompt frequency, even with separate clocks', () => {
  const st = defaultAgentState('a', cfg, start);
  st.core.sleepAt += 3 * hour;
  st.scheduleItems = [{ date: '2026-01-06', kind: 'work', title: 'Workshop', start: '10:15', end: '17:40' }];
  const end = start + 48 * hour;
  const once = applyTurn(st, cfg, end, []).state;
  let state = st;
  for (let t = start + 3 * hour; t < end; t += 17 * 60000) state = applyTurn(state, cfg, t, []).state;
  const many = applyTurn(state, cfg, end, []).state;
  near(once.core.S, many.core.S);
  near(once.core.drift, many.core.drift);
  assert.equal(once.bridge.phaseOffset, 0, 'no invented missed cue');
  assert.deepEqual(scheduleIntervals(cfg.scheduleItems, 'UTC', end, start), []);
});

test('sleep uses physical elapsed time on both New York clock changes', () => {
  for (const [date, length] of [['2026-03-08T04:00Z', 6], ['2026-11-01T03:00Z', 8]]) {
    const from = Date.parse(date);
    const spans = scheduleIntervals(cfg.scheduleItems, 'America/New_York', from, from + 10 * hour);
    assert.equal(spans[0].asleep, true);
    assert.equal(spans[0].until - from, length * hour);
    assert.equal(spans[1].asleep, false);
  }
});

test('dated exceptions can replace recurring slots and past overnight dates stay in the past', () => {
  const item = { id: 'exception', title: 'Train', start: '00:30', end: '01:00', weekday: 2, kind: 'work' };
  const res = applySchedule([item], 'update', { id: item.id, date: '2026-01-06' });
  assert.equal(res.changed, 1);
  assert.equal(res.items[0].weekday, undefined);
  const active = currentActivity([...cfg.scheduleItems, ...res.items], start + 2.5 * hour, 'UTC');
  assert.equal(active.item.id, item.id);
  assert.equal(applySchedule(res.items, 'update', { id: item.id, weekday: 3 }).items[0].date, undefined);
  const expired = { ...res.items[0], start: '23:00', end: '06:00' };
  assert.deepEqual(upcoming([expired], start + 75 * hour, 'UTC'), []);
});

test('intentional empty schedules survive restart but old empty records retain the default', () => {
  const cleared = scheduleFromConfig(resolveConfig({ scheduleItems: [] }));
  const load = raw => resolveConfig(mergeTemplateConfig({}, null, sanitizeScheduleState(raw))).scheduleItems;
  assert.deepEqual(load(JSON.parse(JSON.stringify(cleared))), []);
  assert.equal(load({ version: 2, items: [] }).length, 28);
});
