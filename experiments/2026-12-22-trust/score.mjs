import { readFileSync } from 'node:fs';
import { observations, analyze } from './analysis.mjs';
import { scaleFit, validateTransfer } from './transfer.mjs';

const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2) throw Error('Pass both CSV files together or neither');

const rows = observations(
  readFileSync(args[0] ?? new URL('observations.csv', import.meta.url), 'utf8'),
);
const result = analyze(rows);
result.scale = scaleFit(rows);
result.transfer = validateTransfer(
  readFileSync(args[1] ?? new URL('transfer.csv', import.meta.url), 'utf8'),
  result,
  result.scale,
);
console.log(JSON.stringify(result, (_, v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v), 2));
