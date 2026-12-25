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
function fixture(t, overrides = {}, stateDir, grants = {}) {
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
    config: { plugins: { entries: { 'psyche-flow': { hooks: grants } } } },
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

test('without the admin request grant the legacy path only appends system context', async (t) => {
  const { hooks } = fixture(t);
  assert.equal(hooks.before_model_request, undefined);
  const result = await hooks.before_prompt_build({}, ctx);
  assert.equal(result.systemPrompt, undefined);
  assert.equal(result.appendContext, undefined);
  assert.match(result.appendSystemContext, /<psyche-flow>/);
  assert.match(result.appendSystemContext, /<data>/);
});

test('legacy prompt builds each return one current block without mutating input messages', async (t) => {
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
const grant = { allowModelRequest: true };
const current = { agentId: 'main', sessionKey: 'agent:main:web', sessionId: 's', runId: 'run1' };
const turnRequest = (rules) => ({
  runtime: 'embedded', requestKind: 'turn',
  payload: { messages: [{ role: 'system', content: 'HOST\n' + rules }, { role: 'user', content: 'hi' }] },
});

test('diagnostics distinguish a built prompt from an attached, existing or unmatched snapshot', async t => {
  const { hooks, diagnostics } = fixture(t, {}, undefined, grant);
  const { appendSystemContext: rules } = await hooks.before_prompt_build({}, current);
  assert.match(await diagnostics(), /injection path: split\n  request snapshots: attached 0/);
  const request = turnRequest(rules);
  const { payload } = await hooks.before_model_request(request, current);
  await hooks.before_model_request({ ...request, payload }, current);
  await hooks.before_model_request(turnRequest('missing rules'), current);
  await hooks.before_model_request(request, { ...current, runId: 'never admitted' });
  const result = await diagnostics();
  assert.match(result, /attached 1 · already present 1 · unmatched 1/);
  assert.doesNotMatch(result, /missing rules|run1|<psyche-flow/);
});

test('only an explicit admin grant enables model requests', (t) => {
  const { hooks } = fixture(t, { allowModelRequest: true });
  assert.equal(hooks.before_model_request, undefined);
});

for (const field of ['allowPromptModification', 'allowConversationAccess']) {
  test('a denied ' + field + ' prevents request hook registration', (t) => {
    const { hooks } = fixture(t, {}, undefined, { ...grant, [field]: false });
    assert.equal(hooks.before_model_request, undefined);
  });
}

test('20 turns keep one stable rule block and leave changing state out of history', async (t) => {
  const { hooks, run, state } = fixture(t, {}, undefined, grant);
  const messages = [];
  let cached, first;
  for (let i = 0; i < 20; i++) {
    const context = { ...current, runId: 'turn-' + i };
    messages.push({ role: 'user', content: 'turn-' + i });
    const { appendSystemContext: rules } = await hooks.before_prompt_build({ messages }, context);
    cached ??= rules;
    assert.equal(rules, cached);
    assert.match(rules, /<psyche-flow-rules>/);
    assert.doesNotMatch(rules, /<psyche-flow>|It is |<data>\n|Joy strong/);
    const request = turnRequest(cached);
    request.payload.messages.splice(1, 1, ...messages);
    const before = structuredClone(request);
    const { payload } = await hooks.before_model_request(request, context);
    const text = payload.messages[0].content;
    assert.equal(text.match(/<psyche-flow>/g)?.length, 1);
    assert.equal(text.match(/<psyche-flow-rules>/g)?.length, 1);
    assert.deepEqual(payload.messages.slice(1), messages);
    assert.deepEqual(request, before);
    if (!i) {
      first = text;
      await run('psyche_report', { kind: 'affect', deltas: { joy: 0.9 } });
    } else assert.notEqual(text, first);
    // Tool loops reuse the original turn's readout even after a state change.
    const saved = structuredClone(state());
    assert.deepEqual((await hooks.before_model_request(request, context)).payload, payload);
    assert.equal(await hooks.before_model_request({ ...request, payload }, context), undefined);
    assert.deepEqual(state(), saved);
    messages.push({ role: 'assistant', content: 'ok' });
    await hooks.agent_end({ runId: context.runId, messages }, context);
    assert.equal(await hooks.before_model_request(request, context), undefined);
  }
  assert.doesNotMatch(JSON.stringify(state()), /<psyche-flow>|HOST/);
});

test('frozen snapshots stay scoped to the admitted run, agent and session', async (t) => {
  const { hooks, run } = fixture(t, {}, undefined, grant);
  const { appendSystemContext } = await hooks.before_prompt_build({}, current);
  const request = turnRequest(appendSystemContext);
  const read = (ctx, changes = {}) => hooks.before_model_request({ ...request, ...changes }, ctx);
  const initial = await read(current);
  assert.ok(initial);
  for (const changes of [
    { runId: 'other' }, { runId: undefined }, { agentId: 'other' }, { sessionKey: 'other' },
    { sessionId: 'other' }, { inputProvenance: { kind: 'internal_system' } },
  ]) assert.equal(await read({ ...current, ...changes }), undefined);
  for (const changes of [
    { runtime: 'cli' }, { requestKind: 'side_question' }, { requestKind: 'compaction' },
    { requestKind: 'future' }, { payload: { prompt: appendSystemContext } },
  ]) assert.equal(await read(current, changes), undefined);
  await run('psyche_report', { kind: 'affect', deltas: { joy: 0.9 } });
  const parallel = { ...current, runId: 'parallel' };
  await hooks.before_prompt_build({}, parallel);
  assert.notDeepEqual(await read(parallel), initial);
  assert.deepEqual(await read(current), initial);
  await hooks.agent_end({ messages: [] }, parallel);
  assert.equal(await read(parallel), undefined);
  assert.deepEqual(await read(current), initial);
  assert.equal(await hooks.before_prompt_build({}, { ...current, inputProvenance: { kind: 'inter_session' } }), undefined);
  assert.equal(await read(current), undefined);
  assert.equal(await hooks.before_prompt_build({}, { agentId: 'main' }), undefined);
});

test('specific praise can be reported from a calm snapshot and reaches the next request once', async t => {
  const f = fixture(t, {}, undefined, grant);
  const snapshot = async runId => {
    const context = { ...current, runId };
    const { appendSystemContext: rules } = await f.hooks.before_prompt_build({}, context);
    assert.match(rules, /meaningful new event actually occurs.*psyche_report/);
    const { payload } = await f.hooks.before_model_request(turnRequest(rules), context);
    return payload.messages[0].content.slice(payload.messages[0].content.indexOf('<psyche-flow>'));
  };
  const before = await snapshot('before');
  const praise = { kind: 'appraisal', goalImpact: 0.8, relevance: 0.8, certainty: 0.9, control: 0.6, agency: 'other' };
  const result = await f.run('psyche_report', praise);
  assert.equal(result.details.ok, true);
  const after = await snapshot('after');
  assert.doesNotMatch(before, /joy [^\n]*above usual/i);
  assert.match(after, /joy [^(]*\((?:well )?above usual/i);
  assert.equal(after.match(/<psyche-flow>/g)?.length, 1);
});
