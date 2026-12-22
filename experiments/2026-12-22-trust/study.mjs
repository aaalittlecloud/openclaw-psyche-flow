// Build the local report and the public aggregate from the same measurements.
import { readFileSync } from 'node:fs';
import { analyze, observations, mean } from './analysis.mjs';
import { scaleFit, validateTransfer } from './transfer.mjs';

export const journalDir = protocol => 'reports/replication-4.2.0/trust-' + protocol.slice(0, 12);
export const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');

export function study() {
  const rows = observations(read('observations.csv'));
  const result = analyze(rows);
  const scale = scaleFit(rows);
  const transfer = validateTransfer(read('transfer.csv'), result, scale);
  const breaches = transfer.series.flat().filter(r => r.event === 'breach');
  const meta = ['run.json', 'transfer.json'].map(file => JSON.parse(read(file)));
  const scored = transfer.series.flatMap(group => group.slice(2));
  const summary = {
    attempts: meta[0].attempts + meta[1].attempts,
    valid: rows.length + transfer.series.flat().length,
    heldOut: result.heldOut, candidate: result.candidate, scale, median: result.median,
    transfer: transfer.overall,
    count: scored.length, breaches: breaches.length,
    breachBias: mean(breaches.map(r => r.scaled - r.forecast)),
    behavior: result.points.filter(p => [5, 6, 7, 19].includes(p.i))
      .map(({ day, path, control, injected }) => ({ day, path, control, injected })),
  };
  return { summary, result, meta, rows, scale, transfer };
}
