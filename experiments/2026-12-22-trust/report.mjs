// Build a static report. By default use only the checked-in numeric data.
// --local-replies includes synthetic text from the two exact, verified logs.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cases, fork, parseOutput, script } from './design.mjs';
import { observations, analyze } from './analysis.mjs';
import { scaleFit, validateTransfer, projects, newScript } from './transfer.mjs';

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const raw = process.argv.includes('--local-replies');
function replies(file) {
  if (!raw) return {};
  const meta = JSON.parse(read(file));
  const journal = readFileSync('reports/trust-' + meta.protocol.slice(0, 12) + '/raw.jsonl');
  if (createHash('sha256').update(journal).digest('hex') !== meta.sha256) throw Error('Journal mismatch');
  const logs = journal
    .toString('utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  return Object.fromEntries(
    logs.filter((row) => row.ok).map((row) => [row.name, parseOutput(row.text).reply]),
  );
}
const primary = replies('run.json'),
  extra = replies('transfer.json');
const rows = observations(read('observations.csv'));
const stats = analyze(rows);
const scale = scaleFit(rows);
const transfer = validateTransfer(read('transfer.csv'), stats, scale);
const groups = projects.map(([name], id) => {
  const prompts = newScript(projects[id]);
  return {
    name,
    rows: transfer.series[id].map((point, i) => ({
      ...point,
      user: prompts[i].user,
      reply: extra[id + '-0-shared-' + i],
    })),
  };
});
const main = cases.map(([name], id) => ({
  name,
  branches: ['contact', 'repair'].map((branch, b) =>
    script(id, !!b).map((event, i) => {
      const path = i < fork ? 'shared' : branch;
      const point = stats.points.find((x) => x.i === i && x.path === path);
      const pair = [0, 1].map((on) => {
        const r = rows.find((x) => x.i === i && x.id === id && x.on === on && x.path === path);
        return { ...r, reply: primary[[id, on, path, i].join('-')] };
      });
      return {
        ...event,
        pair,
        forecast: pair[0].forecast,
        injected: pair[1].forecast,
        baseline: point.baseline,
        candidate: point.candidate,
      };
    }),
  ),
}));
const data = {
  groups,
  main,
  loss: transfer.overall,
  scores: transfer.projects,
  raw,
  scale,
  median: stats.median,
};
const html = read('viewer.html').replace(/\/\*DATA\*\/\s*null/, () =>
  JSON.stringify(data).replaceAll('<', '\\u003c'),
);
if (html.includes('/*DATA*/')) throw Error('Could not populate viewer');
mkdirSync('reports', { recursive: true });
const out = raw ? 'reports/trust-local.html' : 'reports/trust.html';
writeFileSync(out, html);
console.log(out);
