import test from 'node:test';
import assert from 'node:assert/strict';
import { createTools } from '../src/tools.ts';
import { AgentStateStore } from '../src/state-store.ts';
import { resolveConfig } from '../src/config.ts';
import { EMOTION_IDS, logit } from '../src/core/index.ts';
import { defaultAgentState } from '../src/state.ts';

function memoryBackend(initial = new Map()) {
  return {
    data: initial,
    async lookup(key) { return initial.get(key); },
    async register(key, value) { initial.set(key, value); },
    async registerIfAbsent(key, value) {
      if (initial.has(key)) return false;
      initial.set(key, value);
      return true;
    },
  };
}

function fixture(over = {}) {
  const backend = memoryBackend();
  let config = resolveConfig({ whitelist: ['main'], timezone: 'UTC', initialSleepiness: 10, ...over });
  let globalSchedule = [];
  const store = new AgentStateStore(backend);
  const tools = createTools(
    {
      store,
      getConfig: () => config,
      setConfig: (next) => { config = next; },
      setSchedule: (items) => { globalSchedule = items; },
    },
    { agentId: 'main' },
  );
  return {
    tools, store, backend, config: () => config, schedule: () => globalSchedule,
    byName: (name) => tools.find((t) => t.name === name),
  };
}

const run = (tool, params = {}) => tool.execute('call-1', params);

test('all tool writes convert async failures to structured errors', async () => {
  const f = fixture({ loadEnabled: true });
  f.store.withAgentLock = async () => { throw new Error('write unavailable'); };
  for (const [name, params] of [
    ['psyche_schedule', { action: 'add', entries: [{ title: 'Rest', weekday: 1, start: '22:00', end: '23:00', kind: 'rest' }] }],
    ['psyche_event', { action: 'add', entries: [{ name: 'Test', text: 'x', cron: '0 12 * * *' }] }],
    ['psyche_config', { action: 'set', patch: { personality: 'reactive' } }],
    ['psyche_state_reset', { scope: 'emotions' }],
    ['psyche_report', { kind: 'affect', deltas: { joy: 0.3 } }],
    ['psyche_report', { kind: 'appraisal', goalImpact: -0.3, relevance: 1, certainty: 0.5, control: 0.2 }],
    ['psyche_report', { kind: 'stress', level: 0.5 }],
    ['psyche_report', { kind: 'regulation', strategy: 'suppression' }],
    ['psyche_report', { kind: 'relation', action: 'define', partnerId: 'alice' }],
  ]) {
    const result = await runTool(f, name, params);
    assert.equal(result.details.ok, false, name);
    assert.match(result.content[0].text, /write unavailable/, name);
  }
});

function runTool(f, name, params) {
  return run(f.byName(name), params);
}

test('createTools exposes the model tools with descriptions', () => {
  const f = fixture();
  assert.deepEqual(f.tools.map((t) => t.name), [
    'psyche_schedule', 'psyche_event', 'psyche_config', 'psyche_state_reset', 'psyche_report', 'psyche_help',
  ]);
  for (const t of f.tools) assert.ok(t.description.length > 0, `${t.name} has a description`);
});

test('psyche_report rejects an unknown kind without changing state', async () => {
  const f = fixture();
  const before = await f.store.get('main');
  const result = await runTool(f, 'psyche_report', { kind: 'bogus' });
  assert.equal(result.details.ok, false);
  assert.match(result.content[0].text, /kind must be/);
  const after = await f.store.get('main');
  assert.equal(after.core.logits.joy, before.core.logits.joy);
});

test('tools fail closed for a non-whitelisted agent', async () => {
  const backend = memoryBackend();
  const store = new AgentStateStore(backend);
  const tools = createTools(
    {
      store,
      getConfig: () => resolveConfig({ whitelist: ['main'] }),
      setConfig: () => {},
      setSchedule: () => {},
    },
    { agentId: 'bob' },
  );
  for (const tool of tools) {
    const result = await tool.execute('c', tool.name === 'psyche_report' ? { kind: 'affect', deltas: { joy: 0.5 } } : {});
    assert.equal(result.details.ok, false, `${tool.name} rejects bob`);
    assert.match(result.content[0].text, /whitelist/i);
  }
});

test('psyche_help is a read-only on-demand guide with a closed topic set', async () => {
  const f = fixture();
  const help = f.byName('psyche_help');
  const overview = await help.execute('c', { topic: 'overview' });
  assert.equal(overview.details.ok, true);
  assert.match(overview.content[0].text, /private style-and-state aid/i);
  const all = await help.execute('c', { topic: 'all' });
  assert.match(all.content[0].text, /\[boundaries\]/);
  const proto = await help.execute('c', { topic: 'toString' });
  assert.equal(proto.details.ok, false);
});

test('affect report applies mood deltas through the facade and auto-eases the opposite', async () => {
  const f = fixture();
  const before = await f.store.get('main');
  assert.equal(before.version, 4);
  const joyBefore = before.core.logits.joy;
  const sadnessBefore = before.core.logits.sadness;
  const result = await runTool(f, 'psyche_report', { kind: 'affect', deltas: { joy: 1 } });
  assert.equal(result.details.ok, true);
  const after = await f.store.get('main');
  // joy logit lifted, sadness (opposite on wheel) suppressed
  assert.ok(after.core.logits.joy > joyBefore);
  assert.ok(after.core.logits.sadness < sadnessBefore);
});

test('affect report filters unknown ids and empty deltas; caps at 3 applied', async () => {
  const f = fixture();
  assert.equal((await runTool(f, 'psyche_report', { kind: 'affect', deltas: { calm: 0.5 } })).details.ok, false);
  assert.equal((await runTool(f, 'psyche_report', { kind: 'affect', deltas: { joy: 0 } })).details.ok, false);
  // A direct call bypasses the host schema. The report still selects three deltas.
  const four = Object.fromEntries(EMOTION_IDS.slice(0, 4).map((id) => [id, 0.5]));
  const r = await runTool(f, 'psyche_report', { kind: 'affect', deltas: four });
  assert.equal(r.details.ok, true);
  assert.match(r.content[0].text, /Applied 3 affect impulse/);
});

test('psyche_config rejects direct state writes and applies personality overrides', async () => {
  const f = fixture();
  // Direct state writes are not config fields: rejected as unknown keys.
  assert.equal((await runTool(f, 'psyche_config', { action: 'set', patch: { sleepiness: 42 } })).details.ok, false);
  const ok = await runTool(f, 'psyche_config', { action: 'set', patch: { personality: 'reactive' } });
  assert.equal(ok.details.ok, true);
  const s = await f.store.get('main');
  assert.equal(s.overrides.personality, 'reactive');
});

test('psyche_config rejects an unknown emotion id in dynamics', async () => {
  const f = fixture();
  const r = await runTool(f, 'psyche_config', { action: 'set', patch: { dynamics: { contempt: { halfLifeHours: 2 } } } });
  assert.equal(r.details.ok, false);
  assert.match(r.content[0].text, /No modifiable fields|unknown keys/);
});

test('psyche_config reports the core model and resolved rates', async () => {
  const f = fixture();
  const r = await runTool(f, 'psyche_config', { action: 'query' });
  assert.equal(r.details.ok, true);
  const text = r.content[0].text;
  assert.match(text, /Plutchik 8/);
  assert.match(text, /Big Five/i);
  assert.match(text, /tauWake/);
  assert.match(text, /Friction/);
  assert.equal(text.includes('disgustCfg'), false);
});

test('psyche_config query rounds half-lives so binary float tails never leak', async () => {
  // moderate produces raw values like 0.17450000000000002 and 3.9599999999999995.
  const f = fixture({ personality: 'moderate' });
  const r = await runTool(f, 'psyche_config', { action: 'query' });
  assert.equal(r.details.ok, true);
  const text = r.content[0].text;
  // Every printed half-life is `h=<number>h` or `half-life <number>h`, at most 2 decimals.
  const printed = [...text.matchAll(/(?:h=|half-life )([0-9.]+)h/g)].map((m) => m[1]);
  assert.ok(printed.length > 0, 'half-lives are printed');
  for (const v of printed) {
    assert.match(v, /^\d+(\.\d{1,2})?$/, `half-life ${v} has no float tail`);
  }
  assert.equal(text.includes('0000000'), false, 'no binary float tail anywhere');
});

test('psyche_schedule/query round-trip an agent schedule', async () => {
  const f = fixture();
  const add = await runTool(f, 'psyche_schedule', {
    action: 'add',
    entries: [{ title: 'Rest', weekday: 1, start: '22:00', end: '23:00', kind: 'rest' }],
  });
  assert.equal(add.details.ok, true);
  assert.match(add.content[0].text, /ids:/);
  const s = await f.store.get('main');
  assert.equal(s.scheduleItems.length, 1);
  assert.ok(s.scheduleItems[0].id);
  const q = await runTool(f, 'psyche_schedule', { action: 'query', scope: 'agent', range: 'week' });
  assert.equal(q.details.ok, true);
  assert.match(q.content[0].text, /Rest/);
  assert.match(q.content[0].text, /kind rest/, 'query exposes activity kind');
});

test('psyche_event query exposes cooldownDays and exclusiveGroup', async () => {
  const f = fixture();
  const add = await runTool(f, 'psyche_event', {
    action: 'add',
    entries: [{
      name: 'Test event', text: 'x', cron: '0 12 * * *', probability: 0.5,
      cooldownDays: 3, exclusiveGroup: 'testgrp', emotionDelta: { joy: 0.2 },
    }],
  });
  assert.equal(add.details.ok, true);
  const q = await runTool(f, 'psyche_event', { action: 'query' });
  assert.match(q.content[0].text, /cooldown 3d/);
  assert.match(q.content[0].text, /group testgrp/);
});

test('psyche_config exposes timezone', async () => {
  const f = fixture();
  const q = await runTool(f, 'psyche_config', { action: 'query' });
  assert.match(q.content[0].text, /Timezone: UTC/);
});

test('affect report distinguishes submitted magnitudes from applied impulse count', async () => {
  const f = fixture();
  const r = await runTool(f, 'psyche_report', { kind: 'affect', deltas: { joy: 0.3, fear: -0.2 } });
  assert.equal(r.details.ok, true);
  const text = r.content[0].text;
  assert.match(text, /Submitted deltas:.*Applied 2 affect impulse/);
  assert.match(text, /Joy \+0.3/);
  assert.match(text, /Fear -0.2/);
  assert.equal(text.includes('missing key'), false);
  assert.equal(text.includes('no noticeable change'), false);
});

test('psyche_schedule validates action and rejects an empty list', async () => {
  const f = fixture();
  assert.equal((await runTool(f, 'psyche_schedule', { action: 'bogus', entries: [] })).details.ok, false);
  assert.equal((await runTool(f, 'psyche_schedule', { action: 'add', entries: [] })).details.ok, false);
});

test('psyche_event/query round-trip an event with Plutchik ids', async () => {
  const f = fixture();
  const add = await runTool(f, 'psyche_event', {
    action: 'add',
    entries: [{ name: 'Good news', text: 'A small joy', cron: '0 9 * * *', emotionDelta: { anticipation: 0.5 } }],
  });
  assert.equal(add.details.ok, true);
  const q = await runTool(f, 'psyche_event', { action: 'query' });
  assert.equal(q.details.ok, true);
  assert.match(q.content[0].text, /Good news/);
  assert.match(q.content[0].text, /anticipation/);
});

test('psyche_event rejects an unknown emotion id', async () => {
  const f = fixture();
  const r = await runTool(f, 'psyche_event', {
    action: 'add',
    entries: [{ name: 'Bad', text: 'x', cron: '0 9 * * *', emotionDelta: { contempt: 0.5 } }],
  });
  assert.equal(r.details.ok, false);
  assert.match(r.content[0].text, /Unknown emotionDelta key/);
});

test('relation report defines, reports, queries and forgets a partner through the facade', async () => {
  const f = fixture();
  const bad = await runTool(f, 'psyche_report', { kind: 'relation', action: 'define', partnerId: '__proto__' });
  assert.equal(bad.details.ok, false, 'prototype keys are rejected');

  const defined = await runTool(f, 'psyche_report', { kind: 'relation',
    action: 'define', partnerId: 'alice', label: 'romantic', anxiety: 0.6, avoidance: 0.2,
  });
  assert.equal(defined.details.ok, true);
  let st = await f.store.get('main');
  assert.equal(st.bridge.relations.alice.model, 'communal', 'label infers the Fiske model');
  assert.equal(st.bridge.relations.alice.orientation.anxiety, 0.6);
  assert.equal(st.bridge.activePartnerId, 'alice');

  const event = await runTool(f, 'psyche_report', { kind: 'relation',
    action: 'event', partnerId: 'alice', event: 'disclosure',
  });
  assert.equal(event.details.ok, true);
  st = await f.store.get('main');
  assert.ok(st.bridge.relations.alice.closeness > 0, 'reciprocal disclosure builds closeness');
  assert.equal(st.bridge.relations.alice.interactions, 1);

  const query = await runTool(f, 'psyche_report', { kind: 'relation', action: 'query' });
  assert.match(query.content[0].text, /alice/);
  assert.match(query.content[0].text, /communal/);

  const removed = await runTool(f, 'psyche_report', { kind: 'relation', action: 'remove', partnerId: 'alice' });
  assert.equal(removed.details.ok, true);
  st = await f.store.get('main');
  assert.equal(st.bridge.relations.alice, undefined);
  assert.equal(st.bridge.activePartnerId, null);
});

test('appraisal tool rejects incomplete, ambiguous and out-of-range reports without a write', async () => {
  const f = fixture();
  const valid = { kind: 'appraisal', goalImpact: -0.8, relevance: 1, certainty: 0.5, control: 0.4 };
  for (const patch of [
    { control: undefined },
    { agency: 'invented' },
    { control: null },
    { relevance: 1.01 },
    { goalImpact: -2 },
    { partnerId: 'a' },
    { event: 'conflict' },
    { intensity: 0.5 },
    { event: 'breach', partnerId: 'a', intensity: 0 },
    { event: 'unknown', partnerId: 'a' },
    { deltas: { joy: 1 } },
    { action: 'event' },
    { level: 0.8 },
    { kind: 'relation', action: 'event', partnerId: 'a', event: 'breach' },
  ]) {
    const response = await runTool(f, 'psyche_report', { ...valid, ...patch });
    assert.equal(response.details.ok, false);
  }
  assert.equal(f.backend.data.size, 0);
  assert.equal((await runTool(f, 'psyche_report', valid)).details.ok, true);
  assert.deepEqual((await f.store.get('main')).bridge.relations, {});
});

test('a social appraisal counts one contact and preserves relationship state through restart', async () => {
  const f = fixture();
  const response = await runTool(f, 'psyche_report', {
    kind: 'appraisal',
    event: 'breach',
    partnerId: 'a',
    goalImpact: -0.8,
    relevance: 1,
    certainty: 1,
    control: 0.2,
    agency: 'other',
  });
  assert.equal(response.details.ok, true);
  await f.store.flush('main');
  const restarted = new AgentStateStore(f.backend);
  const r = (await restarted.get('main')).bridge.relations.a;
  assert.equal(r.interactions, 1);
  assert.ok(r.trust < 0.5 && r.strain > 0);
  const query = await runTool(f, 'psyche_report', { kind: 'relation', action: 'query' });
  assert.match(query.content[0].text, /trust=.*strain=/);
  for (const event of ['apology', 'followThrough']) {
    const result = await runTool(f, 'psyche_report', {
      kind: 'relation',
      action: 'event',
      partnerId: 'a',
      event,
    });
    assert.equal(result.details.ok, true);
  }
  const after = (await f.store.get('main')).bridge.relations.a;
  assert.equal(after.interactions, 3);
  assert.ok(after.trust > r.trust && after.strain < r.strain);
});

test('regulation on a social appraisal stays atomic and actual remedies survive restart', async () => {
  const f = fixture();
  const report = (params) => runTool(f, 'psyche_report', params);
  const data = { kind: 'appraisal', goalImpact: -0.9, relevance: 1, certainty: 0.8, control: 0.5,
    partnerId: 'p', event: 'breach', strategy: 'distraction', strength: 1 };
  for (const patch of [{ strategy: 'suppression' }, { strategy: undefined }, { strength: null },
    { strength: 2 }, { goalImpact: 0.2 }, { relevance: 0 }]) {
    assert.equal((await report({ ...data, ...patch })).details.ok, false);
  }
  assert.equal((await report({ kind: 'regulation', strategy: 'distraction' })).details.ok, false);
  assert.equal((await report({ kind: 'affect', strategy: 'distraction', deltas: { fear: 1 } })).details.ok, false);
  assert.equal(f.backend.data.size, 0);
  assert.match((await report(data)).content[0].text, /distraction/);
  const hurt = (await f.store.get('main')).bridge.relations.p;
  assert.equal(hurt.interactions, 1);
  const remedy = { kind: 'relation', action: 'event', partnerId: 'p', event: 'restitution' };
  assert.equal((await report(remedy)).details.ok, true);
  await f.store.flush('main');
  const stored = (await new AgentStateStore(f.backend).get('main')).bridge.relations.p;
  assert.equal(stored.interactions, 2);
  assert.ok(stored.repair.restitutionUsed && stored.strain < hurt.strain);
  assert.equal(stored.trust, hurt.trust);
  const query = await report({ kind: 'relation', action: 'query' });
  assert.match(query.content[0].text, /latestRuptureStrain=.*apologyUsed=false restitutionUsed=true/);
});

test('regulation report records reappraisal and suppression through the facade', async () => {
  const f = fixture();
  const bad = await runTool(f, 'psyche_report', { kind: 'regulation', strategy: 'bogus' });
  assert.equal(bad.details.ok, false, 'unknown strategy rejected');

  const reap = await runTool(f, 'psyche_report', { kind: 'regulation', strategy: 'reappraisal', strength: 0.7 });
  assert.equal(reap.details.ok, true);
  assert.match(reap.content[0].text, /already formed negative response/);

  const sup = await runTool(f, 'psyche_report', { kind: 'regulation', strategy: 'suppression' });
  assert.equal(sup.details.ok, true);
  assert.match(sup.content[0].text, /unchanged/, 'suppression leaves inner state alone');
});

test('emotion reset clears repeat discounts and drift time, invalid scopes cannot reset everything', async (t) => {
  const f = fixture();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const before = await f.store.get('main');
  before.core.driftAt = now - 3_600_000;
  before.bridge.habituation.joy = { at: now, count: 10 };
  before.bridge.load = 0.4;
  before.overrides.timezone = 'UTC';
  await f.store.set('main', before);
  const invalid = await runTool(f, 'psyche_state_reset', { scope: 'emotion' });
  assert.equal(invalid.details.ok, false);
  assert.deepEqual(await f.store.get('main'), before);
  const reset = await runTool(f, 'psyche_state_reset', { scope: 'emotions' });
  assert.equal(reset.details.ok, true);
  const after = await f.store.get('main');
  assert.equal(after.core.driftAt, now);
  assert.deepEqual(after.bridge.habituation, {});
  assert.equal(after.bridge.load, 0.4);
  assert.deepEqual(after.overrides, before.overrides);
});

test('partial config updates keep siblings, derive changed presets, and reject unknown parameters', async () => {
  const f = fixture({ personality: 'steady', sleep: { fatigueRates: { voicePerChar: 0.24 } } });
  const set = (scope, patch) => runTool(f, 'psyche_config', { action: 'set', scope, patch });
  const original = f.config();
  assert.ok((await set('global', { timezone: 'Asia/Shanghai' })).details.ok);
  assert.equal(f.config().personaId, 'steady');
  assert.deepEqual(f.config().outputRates, original.outputRates);
  assert.ok((await set('global', { personality: 'reactive' })).details.ok);
  assert.deepEqual(f.config().core, resolveConfig({ personality: 'reactive' }).core);
  assert.ok((await set('agent', { age: 40 })).details.ok);
  for (const patch of [{ initialSleepiness: 35 }, { sleep: { tauWkae: 2 } }, { dynamics: { joy: { baseline: '0' } } }, { affect: { gain: 2 } }]) {
    assert.equal((await set('agent', patch)).details.ok, false);
  }
  const state = await f.store.get('main');
  assert.equal(state.overrides.age, 40);
});

test('friction is the canonical reset name and irritation remains an alias', async () => {
  const f = fixture();
  for (const scope of ['friction', 'irritation']) {
    const state = await f.store.get('main');
    state.core.friction = 44;
    await f.store.set('main', state);
    const result = await runTool(f, 'psyche_state_reset', { scope });
    assert.equal(result.details.ok, true);
    assert.equal((await f.store.get('main')).core.friction, 0);
    assert.match(result.content[0].text, /friction/);
  }
});

test('psyche_state_reset scopes work and never mutate unrelated fields', async () => {
  const f = fixture();
  // Seed S and friction directly (reset only clears them).
  const st = await f.store.get('main');
  st.core.S = 60;
  st.core.friction = 20;
  await f.store.set('main', st);
  const r = await runTool(f, 'psyche_state_reset', { scope: 'irritation' });
  assert.equal(r.details.ok, true);
  const s = await f.store.get('main');
  assert.equal(s.core.friction, 0);
  assert.equal(s.core.S, 60, 'sleepiness untouched');
  const all = await runTool(f, 'psyche_state_reset', { scope: 'all' });
  assert.equal(all.details.ok, true);
  assert.equal((await f.store.get('main')).core.S, 10);
});

test('psyche_state_reset relations clears partners without touching other state', async () => {
  const f = fixture();
  const defined = await runTool(f, 'psyche_report', {
    kind: 'relation', action: 'define', partnerId: 'P01', label: 'friend',
  });
  assert.equal(defined.details.ok, true);
  const st = await f.store.get('main');
  assert.equal(Object.keys(st.bridge.relations).length, 1);
  st.core.S = 60;
  st.core.friction = 20;
  st.overrides = { ...st.overrides, dynamics: { fear: { baseline: 0.22, halfLifeHours: 9 } } };
  await f.store.set('main', st);
  const res = await runTool(f, 'psyche_state_reset', { scope: 'relations' });
  assert.equal(res.details.ok, true);
  assert.match(res.content[0].text, /relations/);
  const after = await f.store.get('main');
  assert.deepEqual(after.bridge.relations, {});
  assert.equal(after.bridge.activePartnerId, null);
  assert.equal(after.core.S, 60);
  assert.equal(after.core.friction, 20);
  assert.deepEqual(after.overrides.dynamics.fear, { baseline: 0.22, halfLifeHours: 9 });
});
