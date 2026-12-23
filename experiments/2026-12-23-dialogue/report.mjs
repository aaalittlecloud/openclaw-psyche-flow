import { readFileSync } from 'node:fs';
import { analyze } from './analysis.mjs';
import { digest, limit } from './protocol.mjs';

const read = file => readFileSync(new URL(file,import.meta.url),'utf8');
const rows = read('observations.jsonl').trim().split('\n').map(line => JSON.parse(line));
const run = JSON.parse(read('run.json'));
if (digest(rows) !== run.observationsDigest || rows.length !== run.successes ||
    run.requests < rows.length || run.requests > limit) throw Error('Study manifest mismatch');
const report = analyze(rows);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report,null,2));
} else {
  console.log(run.requests,'requests,',rows.length,'verified observations');
  for (const {units,...summary} of [report.pilot,report.primary,report.vsOff]) console.log(summary);
  console.log('Tokens',report.usage);
  console.log(report.lengths, 'Selected mode:',report.selected);
}
