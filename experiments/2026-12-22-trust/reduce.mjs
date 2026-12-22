// Local only. Convert the complete API journal into address-free measurements.
// Recreate the input transcript at every step, including the fork boundary.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { parseOutput } from './design.mjs';
import { design, messagesFor, remember } from './protocol.mjs';
const transfer = process.argv.includes('--transfer');
const { fork, scenarios, maxCalls, protocol } = design(transfer);
const days = scenarios[0][0];

const hash = (x) => createHash('sha256').update(x).digest('hex');
const raw = readFileSync(process.argv[2]);
const attempts = raw
  .toString('utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const unique = (key) => [...new Set(attempts.map((row) => row[key]))];
const lookup = new Map();
for (const entry of attempts) {
  const list = lookup.get(entry.name) ?? [];
  if (list.some((row) => row.ok) || list.length >= 3)
    throw Error('Duplicate response or extra retry ' + entry.name);
  list.push(entry);
  lookup.set(entry.name, list);
}
if (unique('protocol').length !== 1 || unique('protocol')[0] !== protocol || attempts.length > maxCalls)
  throw Error('Mixed protocol or too many calls');
const rows = ['project,injection,branch,turn,forecast,check,chars,inclusive'];
for (let id = 0; id < scenarios.length; id++) {
  const scripts = scenarios[id];
  for (const inject of transfer ? [0] : [0, 1]) {
    const run = (branch, start, end, history) => {
      for (let i = start; i < end; i++) {
        const row = scripts[Number(branch === 'repair')][i];
        const name = [id, inject, branch, i].join('-');
        const list = lookup.get(name);
        if (!list?.at(-1).ok) throw Error('Missing valid turn ' + name);
        const messages = messagesFor(row, inject, history);
        const request = hash(JSON.stringify(messages));
        if (list.some((x) => x.request !== request)) throw Error('Mismatched history ' + name);
        const { reply, forecast, plan } = parseOutput(list.at(-1).text);
        remember(history, row, reply);
        rows.push(
          [
            id,
            inject,
            branch,
            i,
            forecast,
            Number(plan === 'check'),
            [...reply].length,
            Number(/我们|咱们/u.test(reply)),
          ].join(','),
        );
        lookup.delete(name);
      }
      return history;
    };
    const common = run('shared', 0, fork, []);
    for (const branch of ['contact', 'repair']) run(branch, fork, days.length, [...common]);
  }
}
if (lookup.size) throw Error('Unexpected records');
const total = (field) => attempts.reduce((sum, x) => sum + (x.usage?.[field] ?? 0), 0);
const meta = {
  protocol: unique('protocol')[0],
  commits: unique('head'),
  node: unique('node'),
  model: unique('model'),
  fingerprints: unique('fingerprint'),
  start: unique('start').sort().at(0),
  end: unique('end').sort().at(-1),
  attempts: attempts.length,
  valid: rows.length - 1,
  errors: attempts.filter((r) => !r.ok).map((r) => [r.name, r.status, r.error ?? r.finish]),
  input: total('prompt_tokens'),
  output: total('completion_tokens'),
  cacheHit: total('prompt_cache_hit_tokens'),
  sha256: hash(raw),
};
console.log(meta);
writeFileSync(
  join(dirname(process.argv[2]), transfer ? 'transfer.csv' : 'observations.csv'),
  rows.join('\n') + '\n',
);
writeFileSync(
  join(dirname(process.argv[2]), transfer ? 'transfer.json' : 'run.json'),
  JSON.stringify(meta, null, 2) + '\n',
);
