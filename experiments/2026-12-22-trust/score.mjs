import { readFileSync } from 'node:fs';
import { observations, analyze } from './analysis.mjs';
import { scaleFit, validateTransfer } from './transfer.mjs';

const rows = observations(
  readFileSync(process.argv[2] ?? new URL('observations.csv', import.meta.url), 'utf8'),
);
const result = analyze(rows);
result.scale = scaleFit(rows);
result.transfer = validateTransfer(
  readFileSync(process.argv[3] ?? new URL('transfer.csv', import.meta.url), 'utf8'),
  result,
  result.scale,
);
console.log(JSON.stringify(result, (_, v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v), 2));
