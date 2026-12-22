import test from 'node:test';
import assert from 'node:assert/strict';
import plugin from '../index.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTrace } from '../src/trace.ts';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';

const now = 1_800_000_000_000;
const ctx = { agentId: 'main' };

// Exercise the registered callbacks together without a live gateway or model.
function fixture(t, overrides = {}, stateDir) {
  t.mock.method(Date, 'now', () => now);
  const hooks = {};
  const pluginConfig = {
    whitelist: ['main'], hostSignalsEnabled: true, timezone: 'UTC', randomEventsEnabled: false,
    ...overrides,
  };
  const data = new Map();
  let command, tools;
  plugin.register({
    pluginConfig,
    runtime: { state: {
      resolveStateDir: () => stateDir,
      openKeyedStoreV2: () => ({
        async lookup(key) { return data.get(key); },
        async register(key, value) { data.set(key, structuredClone(value)); },
      }),
    } },
    on(name, fn) { hooks[name] = fn; },
    registerTool(factory) { tools = factory(ctx); },
    registerCommand(cmd) { command = cmd; },
  });
  const config = resolveConfig(pluginConfig);
  return {
    hooks,
    invoke: async (args, agentId = 'main') => (await command.handler({ agentId, args })).text,
    run: (name, params) => tools.find(tool => tool.name === name).execute('tool-id', params),
    state: () => data.get('agent:main'),
    diagnostics: async () => (await command.handler({ ...ctx, args: 'diagnostics' })).text,
    expected: (inputs) => applyTurn(defaultAgentState('main', config), config, now, inputs).state.core,
  };
}

test('trace is opt-in and gated by the normal command admission rules', async (t) => {
  const f = fixture(t);
  await f.hooks.before_prompt_build({}, ctx);
  assert.match(await f.invoke('trace'), /Tracing is off/);
  assert.match(await f.invoke('trace export', 'other'), /whitelist/);
  assert.equal(f.state().transition, undefined);
});

test('registered hooks and tools produce a private, replayable, per-agent export', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'psyche-flow-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const f = fixture(t, { traceEnabled: true, loadEnabled: true, whitelist: ['main', 'second'],
    randomEventsEnabled: true, randomEvents: [{
      id: 'private-event', name: 'private-name', text: 'private-event-text',
      probability: 1, cron: '* * * * *', emotionDelta: { joy: 0.2 },
    }],
  }, dir);
  await f.hooks.after_tool_call({ toolName: 'lookup', toolCallId: 'private-id' }, ctx);
  await f.hooks.before_prompt_build({ prompt: 'private-prompt' }, ctx);
  for (const params of [
    { kind: 'relation', action: 'define', partnerId: 'private-person', label: 'private-label' },
    { kind: 'relation', action: 'event', partnerId: 'private-person', event: 'disclosure' },
    { kind: 'affect', deltas: { sadness: 0.4 } },
    { kind: 'stress', level: 0.6 },
    { kind: 'regulation', strategy: 'reappraisal' },
  ]) assert.equal((await f.run('psyche_report', params)).details.ok, true);
  const event = { runId: 'private-run', messages: [{ role: 'assistant', content: 'private-body' }] };
  await f.hooks.agent_end(event, ctx);
  await f.hooks.agent_end(event, ctx);
  const before = structuredClone(f.state());
  await f.invoke('mood');
  await f.run('psyche_report', { kind: 'relation', action: 'query' });
  assert.match(await f.invoke('trace'), /7 frames/);
  assert.match(await f.invoke('trace', 'second'), /No trace/);
  assert.match(await f.invoke('replay'), /7\/7/);
  const message = await f.invoke('trace export');
  const file = message.match(/psyche-flow\/trace-[a-f0-9-]+\.json/)?.[0];
  assert.ok(file, message);
  const json = await readFile(join(dir, file), 'utf8');
  assert.doesNotMatch(json, /private-|tool-id/);
  const { frames } = parseTrace(json);
  assert.deepEqual(frames[0].input.inputs.map(x => x.source), ['host', 'cron']);
  assert.equal(frames.at(-1).source, 'output');
  assert.deepEqual(frames.at(-1).expected.core, before.core);
  assert.deepEqual(f.state(), before);
  await f.invoke('trace clear');
  assert.match(await f.invoke('replay'), /No trace/);
  assert.deepEqual(f.state(), before);
  await f.hooks.before_prompt_build({}, ctx);
  await f.run('psyche_state_reset', { scope: 'emotions' });
  assert.match(await f.invoke('trace'), /No trace/);
});

test('agent_end bills only this turn, including replies split around tool calls', async (t) => {
  const { hooks, state, expected } = fixture(t);
  const history = [
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'old'.repeat(200), delivery: { mediaUrls: ['old.png'] } },
    { role: 'user', content: 'second' },
  ];
  await hooks.agent_end({ runId: 'empty', messages: history }, ctx);
  assert.equal(state(), undefined, 'no new output, no charge');
  const event = { runId: 'current', messages: [
    ...history,
    { role: 'assistant', content: 'abc' },
    { role: 'toolResult', content: 'ignored' },
    { role: 'assistant', content: '🌿', delivery: { mediaUrls: ['new.png'] } },
  ] };
  await hooks.agent_end(event, ctx);
  await hooks.agent_end(event, ctx);
  assert.deepEqual(state().recentRuns, ['current']);
  assert.deepEqual(state().core, expected([
    { kind: 'output', runId: 'current', text: 4, voice: 0, sticker: 0, media: 1 },
  ]));
});

test('agent_end accepts an output-only batch without a user envelope', async (t) => {
  const { hooks, state, expected } = fixture(t);
  await hooks.agent_end({ runId: 'batch', messages: [{ role: 'assistant', content: 'abc' }] }, ctx);
  assert.deepEqual(state().core, expected([
    { kind: 'output', runId: 'batch', text: 3, voice: 0, sticker: 0, media: 0 },
  ]));
});

test('host retries count once within and across prompt builds, including event-only tool ids', async (t) => {
  const { hooks, state, expected, diagnostics } = fixture(t);
  const tool = { toolName: 'search', toolCallId: '1', error: 'failed' };
  const message = { messageId: '1', success: true };
  for (let i = 0; i < 2; i++) {
    await hooks.after_tool_call(tool, ctx);
    await hooks.message_sent(message, ctx);
  }
  await hooks.before_prompt_build({}, ctx);
  assert.match(await diagnostics(), /buffered 4 · consumed 2 · deduped 2/);
  assert.deepEqual(state().core, expected([
    { kind: 'affectDelta', at: now, source: 'host', deltas: { sadness: 0.1, anger: 0.05, anticipation: 0.02 } },
  ]));
  await hooks.after_tool_call(tool, { ...ctx, toolCallId: '1' });
  await hooks.before_prompt_build({}, ctx);
  assert.match(await diagnostics(), /buffered 5 · consumed 2 · deduped 3/);
});

test('PsycheFlow tools never generate their own host affect signals', async (t) => {
  const { hooks, diagnostics, state, expected } = fixture(t);
  for (const name of ['psyche_report', 'psyche_schedule', 'psyche_event', 'psyche_config', 'psyche_state_reset']) {
    await hooks.after_tool_call({ toolName: name }, ctx);
  }
  await hooks.after_tool_call({ toolName: 'psyche_report', error: 'failed' }, ctx);
  await hooks.before_prompt_build({}, ctx);
  assert.match(await diagnostics(), /buffered 0 · consumed 0 · deduped 0/);
  assert.deepEqual(state().core, expected([]));
});

test('the live injection is appended to the system prompt, never to user turns', async (t) => {
  const { hooks } = fixture(t);
  const result = await hooks.before_prompt_build({}, ctx);
  assert.equal(result.systemPrompt, undefined);
  assert.equal(result.appendContext, undefined);
  assert.match(result.appendSystemContext, /<psyche-flow>/);
  assert.match(result.appendSystemContext, /<data>/);
});

test('repeated builds emit one current system block without modifying the transcript', async (t) => {
  const { hooks, run, state } = fixture(t);
  const messages = [];
  let first;
  for (let turn = 0; turn < 20; turn++) {
    messages.push({ role: 'user', content: 'synthetic turn ' + turn });
    const before = structuredClone(messages);
    const result = await hooks.before_prompt_build({ messages, prompt: messages.at(-1).content }, ctx);
    assert.deepEqual(Object.keys(result), ['appendSystemContext']);
    assert.equal(result.appendSystemContext.match(/<psyche-flow>/g)?.length, 1);
    assert.equal(result.appendSystemContext.match(/<\/psyche-flow>/g)?.length, 1);
    assert.deepEqual(messages, before);
    if (turn === 0) {
      first = result.appendSystemContext;
      await run('psyche_report', { kind: 'affect', deltas: { joy: 0.9 } });
    } else assert.notEqual(result.appendSystemContext, first);
    messages.push({ role: 'assistant', content: 'ok' });
  }
  assert.doesNotMatch(JSON.stringify(state()), /<psyche-flow>|synthetic turn/);
});
