import test from 'node:test';
import assert from 'node:assert/strict';
import { createPsycheCommand } from '../src/commands.ts';
import { AgentStateStore } from '../src/state-store.ts';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { logit, EMOTION_IDS } from '../src/core/index.ts';

// Set a known core logit directly for the reset test.
const applyJoy = (logits) => ({ ...logits, joy: logit(0.9) });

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
  const config = resolveConfig({ whitelist: ['main'], timezone: 'UTC', ...over });
  const store = new AgentStateStore(backend);
  const command = createPsycheCommand({ store, getConfig: () => config });
  return { command, store, backend, config };
}

const invoke = (f, args = '', ctx = { agentId: 'main' }) => f.command.handler({ agentId: 'main', args, ...ctx });

test('reset core uses an exact command and preserves the legacy alias', async () => {
  const f = fixture();
  for (const args of ['reset core', 'mood reset']) {
    const st = await f.store.get('main');
    st.core.friction = 45;
    await f.store.set('main', st);
    assert.match((await invoke(f, args + ' extra')).text, /Unknown argument/);
    assert.equal((await f.store.get('main')).core.friction, 45);
    assert.match((await invoke(f, args)).text, /core reset/);
    assert.equal((await f.store.get('main')).core.friction, 0);
  }
});

test('command metadata and whitelist gate', async () => {
  const f = fixture();
  assert.equal(f.command.name, 'psyche');
  assert.equal(f.command.acceptsArgs, true);
  const denied = await invoke(f, '', { agentId: 'bob' });
  assert.match(denied.text, /whitelist/i);
});

test('/psyche mood shows decayed load without writing the preview back', async (t) => {
  const f = fixture({ loadEnabled: true });
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const state = await f.store.get('main');
  state.bridge.load = 1;
  state.bridge.loadAt = now - 72 * 3_600_000;
  await f.store.set('main', state);
  assert.match((await invoke(f, 'mood')).text, /Stress load: 0\.50/);
  assert.equal((await f.store.get('main')).bridge.load, 1);
});

test('a failed lookup leaves mood and reset retryable without exposing backend errors', async () => {
  const f = fixture();
  f.backend.lookup = async () => { throw new Error('backend details'); };
  for (const command of ['mood', 'mood reset', 'status', 'schedule', 'verbose']) {
    const { text } = await invoke(f, command);
    assert.match(text, /unavailable/i);
    assert.doesNotMatch(text, /backend details/);
  }
  assert.equal(f.backend.data.size, 0);
  assert.match((await invoke(f, 'help')).text, /inspect your inner state/);
});

test('/psyche status shows the 1.0 three-axis state', async () => {
  const f = fixture();
  const text = (await invoke(f)).text;
  assert.match(text, /PsycheFlow status:/);
  assert.match(text, /mood:/);
  assert.match(text, /sleepiness:.*two-process|S \d/);
  assert.match(text, /friction:/);
  assert.match(text, /Details: \/psyche verbose/);
});

test('a neutral agent shows its baseline tint in bands, never spurious percentages', async () => {
  const f = fixture();
  const status = (await invoke(f)).text;
  assert.match(status, /mood: Trust faint · Joy faint/);
  assert.equal(status.includes('13%'), false);
});

test('/psyche mood shows all eight emotions with percentages', async () => {
  const f = fixture();
  const text = (await invoke(f, 'mood')).text;
  assert.match(text, /Mood \(current\):/);
  for (const id of ['joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation']) {
    assert.match(text, new RegExp(id));
  }
  assert.match(text, /Sleepiness:/);
  assert.match(text, /Friction:/);
});

test('/psyche verbose shows logits and two-process sleepiness', async () => {
  const f = fixture();
  const text = (await invoke(f, 'verbose')).text;
  assert.match(text, /detailed state/);
  assert.match(text, /Emotions \(independent intensity/);
  assert.match(text, /Sleepiness \(two-process\):/);
  assert.match(text, /homeostatic S/);
  assert.match(text, /Friction:/);
  assert.match(text, /Config \(resolved\):/);
});

test('/psyche schedule renders the merged schedule', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const f = fixture({ scheduleItems: [{ title: 'Rest', start: '22:00', end: '23:00', date: today, kind: 'sleep' }] });
  const text = (await invoke(f, 'schedule')).text;
  assert.match(text, /Rest/);
});

test('/psyche help and unknown arguments', async () => {
  const f = fixture();
  assert.match((await invoke(f, 'help')).text, /\/psyche verbose/);
  assert.match((await invoke(f, 'bogus')).text, /Unknown argument: bogus/);
});

test('/psyche mood reset clears the dynamic core', async () => {
  const f = fixture();
  const st = await f.store.get('main');
  st.core.logits = applyJoy(st.core.logits);
  st.core.S = 90;
  await f.store.set('main', st);
  const text = (await invoke(f, 'mood reset')).text;
  assert.match(text, /reset to template defaults/i);
  const after = await f.store.get('main');
  assert.equal(after.core.S, 0);
  assert.notDeepEqual(after.core.logits, st.core.logits);
});

test('reading a command snapshot does not persist state', async () => {
  const f = fixture();
  await invoke(f, 'verbose');
  assert.equal(f.backend.data.size, 0);
});
