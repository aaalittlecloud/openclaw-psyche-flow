import { readFileSync } from 'node:fs';
import { observations, analyze } from './analysis.mjs';

const rows = observations(
  readFileSync(process.argv[2] ?? new URL('observations.csv', import.meta.url), 'utf8'),
);
const result = analyze(rows);
console.log(JSON.stringify(result, (_, v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v), 2));
