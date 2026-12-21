import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMPLATE_FIELD_KEYS, templateFromConfig, sanitizeTemplateState,
  scheduleFromConfig, sanitizeScheduleState, mergeTemplateConfig,
  TemplateStore, ScheduleStore,
} from '../src/config-store.ts';
import { resolveConfig } from '../src/config.ts';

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

test('templateFromConfig keeps persona-derived priors out of explicit fields', () => {
  const t = templateFromConfig(resolveConfig({ personality: 'daiyu' }));
  assert.equal(t.personality, 'daiyu', 'id is kept so persona traits survive reload');
  assert.equal(t.sex, null, 'persona-derived sex is not persisted as explicit config');
  const explicit = templateFromConfig(resolveConfig({ personality: 'daiyu', sex: 'male' }));
  assert.equal(explicit.sex, 'male', 'explicit sex is persisted');
});

test('sanitizeTemplateState falls back to defaults for invalid fields', () => {
  const t = sanitizeTemplateState({ version: 3, timezone: 'not-a-zone' });
  assert.ok(t.timezone);
  assert.equal(t.version, 3);
  assert.equal(sanitizeTemplateState(null), null);
});

test('mergeTemplateConfig: admin personality wins, persisted schedule fills missing field', () => {
  const persisted = { personality: 'steady', dynamics: { joy: { baseline: 0.9 } }, timezone: 'UTC' };
  const schedule = { version: 2, items: [] };
  const merged = mergeTemplateConfig({ personality: 'reactive' }, persisted, schedule);
  assert.equal(merged.personality, 'reactive');
  assert.equal(merged.dynamics, undefined, 'stale model groups are dropped');
  assert.equal(merged.timezone, 'UTC');
  assert.deepEqual(merged.scheduleItems, []);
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
