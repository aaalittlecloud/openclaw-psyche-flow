import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, observations, fit, curve, selected } from '../experiments/2026-12-22-trust/analysis.mjs';
import { design, remember, messagesFor } from '../experiments/2026-12-22-trust/protocol.mjs';
import { scaleFit, validateTransfer } from '../experiments/2026-12-22-trust/transfer.mjs';
import { study } from '../experiments/2026-12-22-trust/study.mjs';
import { parseOutput, trajectory } from '../experiments/2026-12-22-trust/design.mjs';
const read = (name) =>
  readFileSync(new URL('../experiments/2026-12-22-trust/' + name, import.meta.url), 'utf8');
const raw = read('observations.csv');
const rows = observations(raw);
const result = analyze(rows);

test('public results use only the complete current run and retain the breach counterexample', () => {
  const { summary, meta } = study();
  assert.equal(summary.valid, 640);
  assert.deepEqual(meta.map(m => m.valid), [512, 128]);
  assert.deepEqual(meta[0].commits, meta[1].commits);
  assert.equal(summary.attempts, summary.valid + meta.flatMap(m => m.errors).length);
  assert.equal(summary.count, 112);
  assert.equal(summary.breaches, 10);
  assert.equal(summary.breachBias.toFixed(2), '18.02');
  assert.equal(summary.heldOut.candidate.toFixed(2), '7.46');
  assert.equal(summary.heldOut.constant.toFixed(2), '6.16');
  assert.doesNotMatch(JSON.stringify(summary), /reply|raw\.jsonl|sha256|fingerprints/);
});

test('study: keep dialogue history, drop forecasts, refresh only current injection', () => {
  const a = trajectory(0, true),
    b = trajectory(0, false);
  assert.deepEqual(a.slice(0, 8), b.slice(0, 8));
  assert.notDeepEqual(a[8], b[8]);
  const prev = [];
  const turn = parseOutput('{"reply":"谢谢你","forecast":73,"plan":"wait"}');
  remember(prev, a[0], turn.reply);
  const input = messagesFor(a[1], false, prev);
  assert.match(input[1].content, /谢谢你/);
  assert.ok(!input[1].content.includes('73'));
  assert.ok(!input[0].content.includes('<psyche-flow>'));
  assert.ok(messagesFor(a[1], true, prev)[0].content.includes(a[1].injection));
  assert.throws(() => parseOutput('{"reply":"hello"}'));
  assert.throws(() => parseOutput('{"reply":"hello","forecast":101,"plan":"wait"}'));
});
test('study: shared history counted once and learning curves agree with the full bridge', () => {
  assert.equal(rows.length, 512);
  assert.equal(result.training.n, 85);
  assert.equal(result.heldOut.n, 51);
  const original = curve();
  for (const repair of [false, true]) {
    const seq = trajectory(0, repair).map((row) => row.trust * 100);
    assert.deepEqual(seq, repair ? original.repair : original.contact);
  }
  assert.equal(design(false).protocol, JSON.parse(read('run.json')).protocol);
  assert.equal(design(true).protocol, JSON.parse(read('transfer.json')).protocol);
});
test('study: reject duplicate, missing, out-of-order or malformed observations', () => {
  assert.throws(() => observations(raw.trim().split('\n').slice(0, -1).join('\n')));
  assert.throws(() => observations(raw + raw));
  assert.throws(() => observations(raw.replace('0,0,shared,0,75', '0,0,shared,0,101')));
  assert.throws(() => observations(raw.replace('0,0,shared,0,75', '0,0,shared,1,70')));
});
test('study: no injection or test outcomes enter either fit', () => {
  const changed = rows.map((r) => (r.on || r.id >= 5 ? { ...r, forecast: 0 } : r));
  assert.deepEqual(analyze(changed).candidate, result.candidate);
  assert.deepEqual(scaleFit(changed), scaleFit(rows));
  assert.throws(() => fit(rows.filter((r) => selected.has(r.i))));
  assert.deepEqual(result.candidate, { breach: 0.2, followThrough: 0.375 });
  assert.ok(result.heldOut.constant < result.heldOut.candidate);
});
test('study: independent histories include cases where calibration loses', () => {
  const scale = scaleFit(rows);
  assert.equal(scale.low, 60);
  assert.equal(scale.high, 100);
  const extra = validateTransfer(read('transfer.csv'), result, scale);
  assert.equal(extra.series.flat().length, 128);
  assert.equal(extra.overall.scaled.toFixed(2), '9.67');
  // This sample beats the constant in all eight projects, but rescaling
  // loses to refitting on the board-game, botanical and craft scripts.
  assert.ok(extra.projects.every(p => p.scaled < p.constant));
  assert.deepEqual(extra.projects.flatMap((p, i) => p.scaled > p.candidate ? [i] : []), [1, 4, 6]);
  assert.throws(() => validateTransfer(read('transfer.csv') + '\nextra', result, scale));
});
