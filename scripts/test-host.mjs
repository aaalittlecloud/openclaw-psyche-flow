// Opt-in local integration test. No gateway, external model or user profile.
// npm pack runs the same plugin build used for distribution.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const pkg = read('package.json');
const sdk = resolve('node_modules/openclaw');
const host = read(join(sdk, 'package.json')).version;
const reports = resolve('reports');
mkdirSync(reports, { recursive: true });
const state = mkdtempSync(join(reports, 'local-host-'));
const file = join(state, 'openclaw.json');
const env = {
  ...process.env, OPENCLAW_HOME: state, OPENCLAW_STATE_DIR: state,
  OPENCLAW_CONFIG_PATH: file, OPENCLAW_NO_RESPAWN: '1', OPENCLAW_DISABLE_AUTO_UPDATE: '1',
};
console.log('OpenClaw', host, 'PsycheFlow', pkg.version, 'test directory', state);

function run(args) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, args, { windowsHide: true, env, timeout: 240_000 });
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', d => out += d);
    child.stderr.setEncoding('utf8').on('data', d => err += d);
    child.on('error', fail);
    child.on('close', (code, signal) => code === 0 ? ok(out)
      : fail(Error([args[1], code ?? signal, err.slice(-1500), out.slice(-600)].join(' '))));
  });
}

const cli = (...args) => run([join(sdk, 'openclaw.mjs'), ...args]);
assert.ok(process.env.npm_execpath, 'Use npm run test:host');
await run([process.env.npm_execpath, 'pack', '--silent', '--pack-destination', state]);
const tgz = join(state, pkg.name + '-' + pkg.version + '.tgz');
// Use the project's peer SDK instead of reinstalling OpenClaw for each trial.
execFileSync('tar', ['-xf', tgz, '-C', state], { windowsHide: true });
const plugin = {
  enabled: true,
  hooks: { allowModelRequest: true, allowPromptModification: true, allowConversationAccess: true },
  config: { whitelist: ['main'], randomEventsEnabled: false },
};
const cfg = { plugins: { load: { paths: [join(state, 'package')] }, entries: { 'psyche-flow': plugin } } };
const save = config => writeFileSync(file, JSON.stringify(config, null, 2));
save(cfg);
await cli('config', 'validate');
const inspection = JSON.parse(await cli('plugins', 'inspect', 'psyche-flow', '--runtime', '--json'));
assert.equal(inspection.plugin.status, 'loaded');
for (const hook of ['before_prompt_build', 'agent_end', 'before_model_request']) {
  assert.ok(inspection.typedHooks.some(h => h.name === hook), 'Missing ' + hook);
}

const zones = ['UTC', 'Asia/Shanghai', 'Europe/Paris'];
const seen = [];
const marker = 'pf' + randomUUID().slice(0, 8);
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const part of req.setEncoding('utf8')) raw += part;
  const payload = JSON.parse(raw);
  const msgs = payload.messages;
  if (!Array.isArray(msgs)) { res.writeHead(400); res.end(); return; }
  const sys = msgs.filter(m => m.role === 'system' || m.role === 'developer');
  const other = JSON.stringify(msgs.filter(m => !sys.includes(m)));
  const system = JSON.stringify(sys);
  const snapshot = system.match(/<psyche-flow>(.*?)<\/psyche-flow>/)?.[1] ?? '';
  seen.push({
    system: system.match(/<psyche-flow>/g)?.length ?? 0,
    rules: system.match(/<psyche-flow-rules>/g)?.length ?? 0,
    elsewhere: other.match(/<psyche-flow(?:-rules)?>/g)?.length ?? 0,
    turns: new Set(other.match(new RegExp(marker + '-[1-3]', 'g')) ?? []).size,
    zone: zones.find(z => snapshot.includes('(' + z + ')')),
  });
  const base = { id: 'chatcmpl-local', model: payload.model, created: Math.floor(Date.now() / 1000) };
  const message = { role: 'assistant', content: 'ACK' };
  if (payload.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [delta, finish_reason] of [[message, null], [{}, 'stop']]) {
      const chunk = { ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] };
      res.write('data: ' + JSON.stringify(chunk) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  } else {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: 'stop' }] }));
  }
});

await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
try {
  const session = randomUUID();
  const mock = {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    api: 'openai-completions', apiKey: 'local-fixture',
    models: [{ id: 'fixture', name: 'Fixture', contextWindow: 65536, maxTokens: 512 }],
  };
  for (const [i, zone] of zones.entries()) {
    // Different visible states, even if all turns finish within one minute.
    plugin.config.timezone = zone;
    save({
      ...cfg,
      agents: { defaults: { workspace: join(state, 'workspace'), skipBootstrap: true, model: { primary: 'mock/fixture' } } },
      models: { providers: { mock } },
    });
    await cli('agent', '--local', '--agent', 'main', '--session-id', session,
      '--message', marker + '-' + (i + 1), '--timeout', '90', '--json');
    console.log('Turn', i + 1, seen.at(-1));
    assert.equal(seen.length, i + 1);
  }
  assert.deepEqual(seen, zones.map((zone, i) => ({ system: 1, rules: 1, elsewhere: 0, turns: i + 1, zone })));
  console.log('PASS');
} finally {
  server.close();
  save(cfg);
  writeFileSync(join(state, 'block-counts.json'), JSON.stringify({ host, plugin: pkg.version, seen }, null, 2));
}
