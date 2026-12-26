import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEntry, applySchedule, sanitizeScheduleItems, timeInZone,
  currentActivity, upcoming, formatItem, formatScheduleText,
} from '../src/schedule.ts';

const base = { title: 'Work', start: '09:00', end: '17:00', weekday: 1, kind: 'work' };

test('a full global schedule cannot hide an agent exception or repeat it as Next', () => {
  const now = Date.UTC(2026, 11, 21, 10);
  const items = Array.from({ length: 200 }, (_, i) => ({ ...base, id: 'g'+i, weekday: 2 }));
  items.push({ ...base, id: 'a', title: 'Exception', date: '2026-12-21', weekday: undefined });
  items.push({ ...base, id: 'next', title: 'Later', start: '18:00', end: '19:00' });
  assert.match(formatScheduleText(items, 'today', now, 'UTC'), /Exception/);
  assert.equal(upcoming(items, now, 'UTC', 1, false)[0].item.title, 'Later');
});

test('validateEntry: add requires title/start/end/kind + weekday or date', () => {
  assert.equal(validateEntry(base, false).ok, true);
  assert.equal(validateEntry({ ...base, weekday: undefined, date: undefined }, false).ok, false);
  assert.equal(validateEntry({ ...base, weekday: 8 }, false).ok, false);
  assert.equal(validateEntry({ ...base, date: '2026-02-30' }, false).ok, false);
  assert.equal(validateEntry({ ...base, kind: 'bogus' }, false).ok, false);
  assert.equal(validateEntry({ ...base, intensity: 2 }, false).ok, false);
  assert.equal(validateEntry({ ...base, type: 'work' }, false).ok, false);
  assert.equal(validateEntry({ ...base, weekday: 1, date: '2026-01-05' }, false).ok, false, 'mutually exclusive');
});

test('validateEntry: start==end rejected, cross-midnight allowed', () => {
  assert.equal(validateEntry({ ...base, end: '09:00' }, false).ok, false);
  assert.equal(validateEntry({ ...base, start: '23:00', end: '07:00' }, false).ok, true);
});

test('applySchedule add / update / remove with ids', () => {
  const added = applySchedule([], 'add', [base]);
  assert.equal(added.changed, 1);
  const id = added.ids[0];
  const updated = applySchedule(added.items, 'update', [{ id, title: 'Deep work' }]);
  assert.equal(updated.items[0].title, 'Deep work');
  const removed = applySchedule(updated.items, 'remove', [{ id }]);
  assert.equal(removed.items.length, 0);
});

test('sanitizeScheduleItems drops invalid and requires canonical kind', () => {
  const items = sanitizeScheduleItems([
    { ...base, id: 'a' },
    { title: 'Sleep', start: '23:00', end: '07:00', weekday: 2, sleepinessRate: -0.5 },
    { bad: true },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'work');
});

test('timeInZone: weekday 1=Mon, invalid tz falls back', () => {
  const t = timeInZone(Date.UTC(2026, 0, 5, 12, 0), 'UTC'); // Monday
  assert.equal(t.weekday, 1);
  assert.equal(t.hhmm, '12:00');
  assert.ok(timeInZone(Date.now(), 'Not/AZone').hhmm);
});

test('currentActivity picks the active slot; earliest start wins', () => {
  const now = Date.UTC(2026, 0, 5, 10, 0); // Monday 10:00
  const items = [
    { ...base, id: 'a', start: '09:00', end: '12:00' },
    { ...base, id: 'b', title: 'Later', start: '10:00', end: '11:30' },
  ];
  const act = currentActivity(items, now, 'UTC');
  assert.equal(act.kind, 'item');
  assert.equal(act.item.id, 'a', 'earliest start wins');
});

test('formatItem shows id only when asked', () => {
  const item = { ...base, id: 'abc', note: 'focus' };
  assert.ok(!formatItem(item).includes('abc'));
  assert.ok(formatItem(item, true).includes('abc'));
  assert.ok(formatScheduleText([item], 'week', Date.now(), 'UTC').length > 0);
});

test('upcoming returns future occurrences sorted', () => {
  const now = Date.UTC(2026, 0, 5, 10, 0);
  const items = [
    { ...base, id: 'today', start: '14:00', end: '15:00' },
    { ...base, id: 'tomorrow', start: '09:00', end: '10:00', weekday: 2 },
  ];
  const list = upcoming(items, now, 'UTC', 5);
  assert.equal(list[0].item.id, 'today');
  assert.equal(list[1].item.id, 'tomorrow');
});
