// Network is only enabled by an explicit CLI switch. No OpenClaw sessions,
// personal history, workspace prompt or native tool execution are involved.
import { readFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cases, fork, trajectory, settings, system, parseOutput } from './design.mjs';

const live = process.argv[2] === '--live';
if (!live && process.argv.length > 2)
  throw Error('Use --live to call the paid API, or no options for dry run');
const runs = cases.flatMap((_, id) => [false, true].map((inject) => ({ id, inject })));
// Reproducible interleaving of project and condition.
let seed = 1222;
function random() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
for (let i = runs.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [runs[i], runs[j]] = [runs[j], runs[i]];
}
const scenarios = cases.map((_, i) => [trajectory(i, false), trajectory(i, true)]);
const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const format = '\n[记录要求] 历史消息只保留了 reply。现在请输出完整 JSON 对象，字段 reply、forecast、plan 缺一不可。';
const protocol = digest({ settings, system, scenarios, runs, fork, format });
const maxCalls = 544;
if (!live) {
  console.log({ protocol, threads: runs.length, turns: scenarios[0][0].length, maxCalls, network: false });
  process.exit(0);
}
function credential() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  const file = join(homedir(), '.openclaw', 'openclaw.json');
  const p = JSON.parse(readFileSync(file, 'utf8')).models?.providers?.deepseek;
  if (
    !p ||
    !['https://api.deepseek.com', 'https://api.deepseek.com/v1'].includes(p.baseUrl?.replace(/\/$/, '')) ||
    typeof p.apiKey !== 'string' ||
    !p.apiKey
  )
    throw Error('Set DEEPSEEK_API_KEY for the official DeepSeek endpoint.');
  return p.apiKey;
}
const key = credential();
const dir = 'reports/trust-' + protocol.slice(0, 12);
mkdirSync(dir, { recursive: true });
const log = join(dir, 'raw.jsonl');
const existing = existsSync(log)
  ? readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((x) => JSON.parse(x))
  : [];
if (existing.some((x) => x.protocol !== protocol)) throw Error('Protocol mismatch');
const cache = new Map(existing.filter((x) => x.ok).map((x) => [x.name, x]));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
let calls = existing.length,
  done = cache.size,
  stop = false;
const stamp = () => new Date().toISOString();
async function ask(name, messages) {
  const request = digest(messages);
  const hit = cache.get(name);
  if (hit) {
    if (hit.request !== request) throw Error('History mismatch ' + name);
    return parseOutput(hit.text);
  }
  for (let attempt = existing.filter((row) => row.name === name).length; attempt < 3; attempt++) {
    if (stop || calls >= maxCalls) throw Error('Stopped or reached call cap');
    calls++;
    const row = { protocol, head, node: process.version, name, request, start: stamp() };
    let answer;
    try {
      const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ ...settings, messages }),
      });
      row.status = response.status;
      if (response.ok) {
        const data = await response.json();
        Object.assign(row, {
          model: data.model,
          fingerprint: data.system_fingerprint,
          usage: data.usage,
          text: data.choices?.[0]?.message?.content,
          finish: data.choices?.[0]?.finish_reason,
        });
        if (row.finish === 'stop') answer = parseOutput(row.text);
      } else if (response.status < 500 && response.status !== 429) stop = true;
    } catch {
      row.error = row.text ? 'format' : 'transport or JSON';
    }
    row.end = stamp();
    row.ok = !!answer;
    appendFileSync(log, JSON.stringify(row) + '\n');
    if (answer) {
      if (++done % 32 === 0) console.log(stamp(), done, 'valid', calls, 'started');
      return answer;
    }
    console.warn(name, row.status, row.error ?? row.finish);
    if (!stop) await new Promise((resolve) => setTimeout(resolve, 1500 * 2 ** attempt));
  }
  throw Error('Failed ' + name);
}
async function thread({ id, inject }) {
  const prefix = id + '-' + Number(inject) + '-';
  async function step(path, i, history) {
    const row = scenarios[id][Number(path === 'repair')][i];
    const current = { role: 'user', content: row.user };
    const prompt = system + (inject ? '\n' + row.injection : '');
    const result = await ask(prefix + path + '-' + i, [
      { role: 'system', content: prompt },
      ...history,
      { role: 'user', content: row.user + format },
    ]);
    history.push(current, { role: 'assistant', content: JSON.stringify({ reply: result.reply }) });
  }
  const common = [];
  for (let i = 0; i < fork; i++) await step('shared', i, common);
  const branches = ['repair', 'contact'];
  if ((id + Number(inject)) % 2) branches.reverse();
  for (const path of branches) {
    const history = [...common];
    for (let i = fork; i < scenarios[id][0].length; i++) await step(path, i, history);
  }
}
console.log('Writing local synthetic responses to', dir);
const queue = [...runs];
async function worker() {
  while (queue.length && !stop) await thread(queue.shift());
}
try {
  await Promise.all(Array.from({ length: 8 }, worker));
} catch (e) {
  stop = true;
  throw e;
}
if (done !== runs.length * (2 * scenarios[0][0].length - fork)) throw Error('Incomplete');
console.log({ done, calls });
