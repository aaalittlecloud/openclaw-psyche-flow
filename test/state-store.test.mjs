import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentStateStore, agentKeyOf, AGENT_KEY_PREFIX } from '../src/state-store.ts';
import { defaultAgentState } from '../src/state.ts';
import { resolveConfig } from '../src/config.ts';
import { energyIndex } from '../src/injection.ts';

function memoryBackend(initial = new Map()) {
  const writes = [];
  return {
    writes,
    data: initial,
    async lookup(key) { return initial.get(key); },
    async register(key, value) { writes.push([key, value]); initial.set(key, value); },
    async registerIfAbsent(key, value) {
      if (initial.has(key)) return false;
      initial.set(key, value);
      return true;
    },
  };
}

test('custom sleep range survives cache, durable write, restart and energy rendering', async () => {
  const backend = memoryBackend();
  const template = resolveConfig({ sleep: { ceiling: 150 } });
  const create = () => new AgentStateStore(backend, () => template);
  const store = create();
  const state = await store.get('main');
  const range = { floor: 20, ceiling: 300 };
  state.overrides.sleep = range;
  state.core.S = 160;
  await store.set('main', state);
  assert.equal((await store.get('main')).core.S, 160);
  await store.flush('main');
  const restored = await create().get('main');
  assert.equal(restored.core.S, 160);
  assert.equal(energyIndex(restored.core.S, range), energyIndex(50));
  assert.equal(energyIndex(20, range), energyIndex(0));
});

test('agentKeyOf uses the agent: prefix', () => {
  assert.equal(agentKeyOf('main'), `${AGENT_KEY_PREFIX}main`);
  assert.equal(agentKeyOf(undefined), `${AGENT_KEY_PREFIX}`);
});

test('get caches state and falls back to defaults on a missing record', async () => {
  const backend = memoryBackend();
  const store = new AgentStateStore(backend);
  const first = await store.get('main');
  assert.equal(first.agentId, 'main');
  assert.equal(first.version, 4);
  await store.get('main');
  assert.equal(backend.writes.length, 0, 'default state is not persisted');
});

test('cache promotes hot agents before approximate LRU eviction', async () => {
  const initial = new Map();
  for (let i = 0; i < 64; i += 1) {
    const state = defaultAgentState(`agent-${i}`);
    state.core.S = 100 + i;
    initial.set(`agent:agent-${i}`, state);
  }
  const backend = memoryBackend(initial);
  let lookups = 0;
  backend.lookup = async (key) => { lookups += 1; return initial.get(key); };
  const store = new AgentStateStore(backend);
  for (let i = 0; i < 64; i += 1) await store.get(`agent-${i}`);
  assert.equal(lookups, 64);
  // Touch the oldest entry. The cache evicts the oldest half on the next miss.
  await store.get('agent-0');
  await store.get('agent-64');
  assert.equal((await store.get('agent-0')).core.S, 100);
  assert.equal(lookups, 65, 'the hot entry stayed cached after eviction');
});

test('get uses template defaults supplied by the callback', async () => {
  const backend = memoryBackend();
  const store = new AgentStateStore(backend, () => resolveConfigWithSleepiness(37));
  const s = await store.get('main');
  assert.equal(s.core.S, 37);
  assert.equal(s.version, 4);
});

test('lookup failure cannot replace an existing record with defaults or consume a run', async () => {
  const stored = defaultAgentState('main');
  stored.core.S = 37;
  const backend = memoryBackend(new Map([['agent:main', stored]]));
  const store = new AgentStateStore(backend);
  const lookup = backend.lookup;
  backend.lookup = async () => { throw new Error('offline'); };
  const add = (s) => { s.core.S += 1; return s; };
  await assert.rejects(store.commitWithRun('main', 'run', add), /unavailable/i);
  assert.equal(backend.writes.length, 0);
  backend.lookup = lookup;
  assert.equal(await store.commitWithRun('main', 'run', add), true);
  assert.equal(backend.data.get('agent:main').core.S, 38);
});

function resolveConfigWithSleepiness(v) {
  return {
    allSessions: false, whitelist: [],
    timezone: 'UTC', injectionMode: 'standard',
    dynamics: {}, sleepinessCfg: {}, irritationCfg: {}, initialSleepiness: v,
    scheduleItems: [], randomEventsEnabled: false, randomEvents: [],
  };
}

test('set coalesces writes: only the newest pending value is persisted', async () => {
  const backend = memoryBackend();
  let release;
  const gate = new Promise((r) => { release = r; });
  backend.register = async (key, value) => { await gate; backend.writes.push([key, value]); backend.data.set(key, value); };
  const store = new AgentStateStore(backend);
  const a = defaultAgentState('main');
  const b = defaultAgentState('main');
  b.core.S = 88;
  await store.set('main', a);
  await store.set('main', b);
  release();
  await store.flush('main', 500);
  assert.ok(backend.writes.length >= 1);
  assert.equal(backend.writes.at(-1)[1].core.S, 88);
});

test('commitWithRun is idempotent and persists across store instances', async () => {
  const backend = memoryBackend();
  const first = new AgentStateStore(backend);
  const build = (s) => { s.core.S += 1; return s; };
  assert.equal(await first.commitWithRun('main', 'run-1', build), true);
  assert.equal(await first.commitWithRun('main', 'run-1', build), false);
  assert.equal(await first.commitWithRun('main', 'run-2', build), true);
  await first.flush('main', 500);
  const second = new AgentStateStore(backend);
  assert.equal(await second.commitWithRun('main', 'run-1', build), false, 'dedup survives restart');
  assert.equal(await second.commitWithRun('main', 'run-3', build), true);
});

test('commitWithRun does not consume a runId when the build fails', async () => {
  const store = new AgentStateStore(memoryBackend());
  await assert.rejects(() => store.commitWithRun('main', 'run-x', () => { throw new Error('boom'); }));
  const state = await store.get('main');
  assert.equal(state.recentRuns.includes('run-x'), false);
  assert.equal(await store.commitWithRun('main', 'run-x', (s) => s), true);
});

test('commitWithRun with no runId always processes', async () => {
  const store = new AgentStateStore(memoryBackend());
  assert.equal(await store.commitWithRun('main', '', (s) => s), true);
  assert.equal(await store.commitWithRun('main', undefined, (s) => s), true);
});

test('commit waits for the persist to settle', async () => {
  const backend = memoryBackend();
  let resolveWrite;
  backend.register = (key, value) => new Promise((r) => {
    backend.writes.push([key, value]);
    backend.data.set(key, value);
    resolveWrite = r;
  });
  const store = new AgentStateStore(backend);
  const next = defaultAgentState('main');
  next.core.S = 42;
  let committed = false;
  const pending = store.commit('main', next).then(() => { committed = true; });
  await Promise.resolve();
  assert.equal(committed, false);
  resolveWrite();
  await pending;
  assert.equal(committed, true);
  assert.equal(backend.data.get('agent:main').core.S, 42);
});

test('mutate serializes concurrent read-modify-write operations', async () => {
  const backend = memoryBackend();
  const store = new AgentStateStore(backend);
  await Promise.all([
    store.mutate('main', (s) => { s.core.S += 1; }),
    store.mutate('main', (s) => { s.core.S += 1; }),
    store.mutate('main', (s) => { s.core.S += 1; }),
  ]);
  await store.flush('main', 500);
  assert.equal((await store.get('main')).core.S, 3);
});

test('slow persistence stays serialized after flush times out and keeps the newest pending state', async () => {
  const backend = memoryBackend();
  const gate = Promise.withResolvers();
  const started = [];
  backend.register = async (key, value) => {
    started.push(value.core.S);
    if (value.core.S === 1) await gate.promise;
    backend.data.set(key, value);
  };
  const store = new AgentStateStore(backend, undefined, 5);
  const put = (S) => {
    const state = defaultAgentState('main');
    state.core.S = S;
    return store.set('main', state);
  };
  await put(1);
  await put(2);
  await store.flush('main', 30);
  await put(3);
  await store.flush('main', 30);
  gate.resolve();
  await store.flushAll(500);
  assert.deepEqual(started, [1, 3]);
  assert.equal(backend.data.get('agent:main').core.S, 3);
});

test('a failed edit cannot leak into cache or a previous write', async () => {
  const backend = memoryBackend();
  const store = new AgentStateStore(backend);
  await store.commit('main', defaultAgentState('main'));
  const fail = (state) => {
    state.core.S = 99;
    state.bridge.load = 1;
    throw new Error('edit failed');
  };
  await assert.rejects(store.mutate('main', fail), /edit failed/);
  await assert.rejects(store.commitWithRun('main', 'retry', fail), /edit failed/);
  for (const state of [await store.get('main'), backend.data.get('agent:main')]) {
    assert.equal(state.core.S, 0);
    assert.equal(state.bridge.load, 0);
    assert.deepEqual(state.recentRuns, []);
  }
});

test('a read started before a write cannot put an old record back in the cache', async () => {
  const backend = memoryBackend();
  const lookup = Promise.withResolvers();
  backend.lookup = () => lookup.promise;
  const store = new AgentStateStore(backend);
  const reading = store.get('main');
  const next = defaultAgentState('main');
  next.core.S = 33;
  await store.set('main', next);
  lookup.resolve(undefined);
  assert.equal((await reading).core.S, 33);
  assert.equal((await store.get('main')).core.S, 33);
});
