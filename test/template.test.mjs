import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMPLATE_FIELD_KEYS, templateFromConfig, sanitizeTemplateState,
  scheduleFromConfig, sanitizeScheduleState, mergeTemplateConfig,
  TemplateStore, ScheduleStore,
} from '../src/config-store.ts';
import { resolveConfig } from '../src/config.ts';
import { currentActivity } from '../src/schedule.ts';

test('templateFromConfig writes a v3 template with all model fields', () => {
  const t = templateFromConfig(resolveConfig({ timezone: 'UTC', initialSleepiness: 20 }));
  assert.equal(t.version, 3);
  for (const key of TEMPLATE_FIELD_KEYS) {
    assert.ok(key in t, `template missing ${key}`);
  }
  assert.equal(t.initialSleepiness, 20);
  assert.ok(t.personality);
  assert.ok(t.dynamics);
  assert.ok(t.affect);
  assert.ok(t.sleep);
  assert.ok(t.friction);
});

test('templateFromConfig keeps the persona id and never carries a sex field', () => {
  const t = templateFromConfig(resolveConfig({ personality: 'daiyu' }));
  assert.equal(t.personality, 'daiyu', 'id is kept so persona defaults survive reload');
  assert.ok(!('sex' in t), 'sex is not a persisted field');
  const explicit = templateFromConfig(resolveConfig({ personality: 'daiyu', age: 60 }));
  assert.equal(explicit.age, 60, 'explicit age is persisted');
});

test('sanitizeTemplateState falls back to defaults for invalid fields', () => {
  const t = sanitizeTemplateState({ version: 3, timezone: 'not-a-zone' });
  assert.ok(t.timezone);
  assert.equal(t.version, 3);
  assert.equal(sanitizeTemplateState(null), null);
});

test('mergeTemplateConfig: admin personality wins, empty persisted schedule keeps defaults', () => {
  const persisted = { personality: 'steady', dynamics: { joy: { baseline: 0.9 } }, timezone: 'UTC' };
  const schedule = { version: 2, items: [] };
  const merged = mergeTemplateConfig({ personality: 'reactive' }, persisted, schedule);
  assert.equal(merged.personality, 'reactive');
  assert.equal(merged.dynamics, undefined, 'stale model groups are dropped');
  assert.equal(merged.timezone, 'UTC');
  assert.equal(merged.scheduleItems, undefined, 'empty persisted schedule falls back to defaults');

  const custom = { version: 2, items: [{ id: 'x', title: 'Work', start: '09:00', end: '10:00', weekday: 1, kind: 'work' }] };
  assert.equal(mergeTemplateConfig({}, persisted, custom).scheduleItems, custom.items,
    'non-empty persisted schedule still wins');
});

test('default schedule covers sleep 23:00–06:00 and three meals every weekday', () => {
  const cfg = resolveConfig({ timezone: 'UTC' });
  const items = cfg.scheduleItems;
  assert.equal(items.length, 28, '7 weekdays × 4 slots');
  assert.equal(items.filter((i) => i.kind === 'sleep').length, 7);
  assert.equal(items.filter((i) => i.kind === 'meal').length, 21);
  for (const item of items) {
    assert.match(item.id, /^(sleep|breakfast|lunch|dinner)-[1-7]$/);
  }
  const at = (iso) => currentActivity(items, Date.parse(iso), 'UTC');
  assert.equal(at('2026-12-22T23:30:00Z').item?.kind, 'sleep', 'asleep after 23:00');
  assert.equal(at('2026-12-23T02:00:00Z').item?.kind, 'sleep', 'still asleep after midnight');
  assert.equal(at('2026-12-23T06:00:00Z').kind, 'free', 'awake at 06:00');
  assert.equal(at('2026-12-23T07:45:00Z').item?.title, 'Breakfast');
  assert.equal(at('2026-12-23T12:10:00Z').item?.title, 'Lunch');
  assert.equal(at('2026-12-23T18:10:00Z').item?.title, 'Dinner');

  const explicit = resolveConfig({ timezone: 'UTC', scheduleItems: [] });
  assert.deepEqual(explicit.scheduleItems, [], 'explicit empty schedule disables defaults');
});

test('template and schedule stores serialize writes; flush waits for the tail', async () => {
  const seen = [];
  const backend = {
    lookup: async () => null,
    registerIfAbsent: async () => true,
    register: async (_key, value) => {
      await new Promise((resolve) => setTimeout(resolve, 3));
      seen.push(value.initialSleepiness ?? value.items?.[0]?.title ?? 0);
    },
  };
  const templates = new TemplateStore(backend, 't');
  const base = templateFromConfig(resolveConfig({}));
  void templates.save({ ...base, initialSleepiness: 1 });
  void templates.save({ ...base, initialSleepiness: 2 });
  void templates.save({ ...base, initialSleepiness: 3 });
  await templates.flush(1000);
  assert.deepEqual(seen, [1, 2, 3], 'consecutive global saves stay ordered');

  const schedules = new ScheduleStore(backend, 's');
  const mkSchedule = (n) => ({ version: 2, items: n === 0 ? [] : [{
    title: `T${n}`, start: '09:00', end: '10:00', weekday: 1, kind: 'work',
  }] });
  void schedules.save(mkSchedule(1));
  void schedules.save(mkSchedule(2));
  await schedules.flush(1000);
  assert.deepEqual(seen.slice(3), ['T1', 'T2'], 'schedule writes are ordered too');
});

test('schedule template round-trips and sanitizes entries', () => {
  const cfg = resolveConfig({
    scheduleItems: [{ title: 'Rest', start: '22:00', end: '23:00', weekday: 1, kind: 'rest' }],
  });
  const t = scheduleFromConfig(cfg);
  assert.equal(t.version, 2);
  const parsed = sanitizeScheduleState(t);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].title, 'Rest');
  assert.deepEqual(sanitizeScheduleState({ version: 99, items: 'bad' }).items, []);
  assert.equal(sanitizeScheduleState('bad'), null);
});
