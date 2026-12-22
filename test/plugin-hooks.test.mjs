import test from 'node:test';
import assert from 'node:assert/strict';
import plugin from '../index.ts';
import { resolveConfig } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { applyTurn } from '../src/turn.ts';

const now = 1_800_000_000_000;
const ctx = { agentId: 'main' };

// Exercise the registered callbacks together without a live gateway or model.
function fixture(t) {
  t.mock.method(Date, 'now', () => now);
  const hooks = {};
  const pluginConfig = {
    whitelist: ['main'], hostSignalsEnabled: true, timezone: 'UTC', randomEventsEnabled: false,
  };
  const data = new Map();
  let command;
  plugin.register({
    pluginConfig,
    runtime: { state: {
      openKeyedStoreV2: () => ({
        async lookup(key) { return data.get(key); },
        async register(key, value) { data.set(key, structuredClone(value)); },
      }),
    } },
    on(name, fn) { hooks[name] = fn; },
    registerTool() {},
    registerCommand(cmd) { command = cmd; },
  });
  const config = resolveConfig(pluginConfig);
  return {
    hooks,
    state: () => data.get('agent:main'),
    diagnostics: async () => (await command.handler({ ...ctx, args: 'diagnostics' })).text,
    expected: (inputs) => applyTurn(defaultAgentState('main', config), config, now, inputs).state.core,
  };
}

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
