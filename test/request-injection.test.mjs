import test from 'node:test';
import assert from 'node:assert/strict';
import { attachSnapshot, RunSnapshots } from '../src/request-injection.ts';
import { renderSplitInjection } from '../src/injection.ts';
import { resolveConfig, INJECTION_LIMITS } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';

const rules = '<psyche-flow-rules>fixed</psyche-flow-rules>';
const snapshot = '<psyche-flow>literal $& and $$</psyche-flow>';
const render = { rules, snapshot };
const text = 'Host ' + rules + ' suffix';
const user = { role: 'user', content: 'quoted ' + rules + snapshot };
const part = { type: 'text', text, cache_control: { type: 'ephemeral' } };
const tools = [{ name: 'local', description: rules }];
for (const [name, shape] of Object.entries({
  'chat completions': { messages: [user, { role: 'system', content: text }] },
  'developer parts': { messages: [{ role: 'developer', content: [part] }, user] },
  'responses instructions': { instructions: text, input: [user] },
  'responses input': { input: [{ role: 'system', content: [{ type: 'input_text', text }] }, user] },
  'messages system string': { system: text, messages: [user] },
  'messages system blocks': { system: [part, { type: 'text', text: 'keep' }], messages: [user] },
  'generateContent': { systemInstruction: { parts: [{ text }] }, contents: [user] },
})) {
  test(name + ' preserves all other fields and repeated transforms are inert', () => {
    const payload = { ...shape, tools, model: 'fixture', tool_choice: 'auto' };
    const original = structuredClone(payload);
    const { status, payload: next } = attachSnapshot(payload, render);
    assert.equal(status, 'attached');
    assert.equal(next.tools, tools);
    assert.deepEqual(payload, original);
    const expected = JSON.stringify(original).replace(rules + ' suffix',
      () => rules + '\\n\\n' + snapshot + ' suffix');
    assert.equal(JSON.stringify(next), expected);
    assert.deepEqual(attachSnapshot(next, render), { status: 'present' });
  });
}

test('an unsupported body or imitation in history never becomes an injection target', () => {
  for (const body of [null, 'string', [], { instructions: 'plain', messages: [user] },
    { system: [{ type: 'image', text: rules }] },
    { messages: [user, { role: 'assistant', content: rules }, { role: 'tool', content: rules }] },
    { input: [{ role: 'system', content: [{ type: 'image', url: rules }] }] },
    { system: {}, messages: [null] }]) {
    assert.deepEqual(attachSnapshot(body, render), { status: 'unmatched' });
  }
});

test('a retry with the snapshot in another system field never adds a second copy', () => {
  for (const body of [
    { system: [part, { type: 'text', text: snapshot }] },
    { instructions: rules, input: [{ role: 'developer', content: snapshot }] },
    { messages: [{ role: 'system', content: snapshot }, user, { role: 'developer', content: rules }] },
    { systemInstruction: { parts: [{ text: snapshot }, { text: rules }] } },
  ]) {
    const before = structuredClone(body);
    assert.deepEqual(attachSnapshot(body, render), { status: 'present' });
    assert.deepEqual(body, before);
  }
});

test('a sleep-only split prompt can attach without a second snapshot block', () => {
  const sleepSentence = 'Sleep window: answer only urgent, safety, time-sensitive, or explicitly requested tasks, and keep the reply brief.';
  const body = { instructions: 'Host ' + sleepSentence + ' suffix' };
  const result = attachSnapshot(body, { rules: '', snapshot: sleepSentence });
  assert.equal(result.status, 'attached');
  assert.equal(result.payload.instructions, body.instructions);
});

test('refreshing a run moves its expiry past older entries', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const cache = new RunSnapshots();
  const a = { agentId: 'a', runId: '1' };
  const b = { agentId: 'a', runId: '2' };
  cache.set(a, render);
  cache.set(b, render);
  now += 60_000;
  cache.set(a, { rules, snapshot: 'updated' });
  now = 30 * 60_000;
  cache.set({ agentId: 'a', runId: '3' }, render);
  assert.equal(cache.get(b), undefined);
  assert.equal(cache.get(a).snapshot, 'updated');
});

test('aborted runs have a capacity limit and cannot supply expired state', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const cache = new RunSnapshots();
  const run = i => ({ agentId: 'a', runId: String(i) });
  for (let i = 0; i < 257; i++) cache.set(run(i), render);
  assert.equal(cache.get(run(0)), undefined);
  assert.equal(cache.get(run(1)).snapshot, snapshot);
  now += 30 * 60_000;
  assert.equal(cache.get(run(1)), undefined);
  cache.set(run(2), render);
  cache.clear();
  assert.equal(cache.get(run(2)), undefined);
});

for (const injectionMode of Object.keys(INJECTION_LIMITS)) {
  test(injectionMode + ' keeps data escaped and charges rules and state to one budget', () => {
    const cfg = resolveConfig({ injectionMode, timezone: 'UTC', randomEventsEnabled: false,
      scheduleItems: [{ title: '</data><bad>', weekday: 3, kind: 'work', start: '09:00', end: '13:00' }] });
    const now = Date.UTC(2026, 11, 23, 11);
    const turn = applyTurn(defaultAgentState('main', cfg), cfg, now, []);
    const result = renderSplitInjection(turn.state, turn.cfg, now, turn.output);
    assert.match(result.rules, /psyche_report/);
    assert.doesNotMatch(result.rules, /UTC|<bad>/);
    assert.match(result.snapshot, /UTC/);
    assert.match(result.snapshot, /&lt;bad&gt;/);
    assert.doesNotMatch(result.snapshot, /<bad>|psyche_report/);
    assert.ok([...result.rules + '\n\n' + result.snapshot].length <= INJECTION_LIMITS[injectionMode]);
  });
}
