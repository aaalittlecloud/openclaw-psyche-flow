import { readFileSync } from 'node:fs';
import * as protocol from './protocol.mjs';
import { replayPaired } from '../replay-paired.mjs';
import { mean, interval } from '../2026-12-23-dialogue/stats.mjs';

const { metrics, scenarios, models, limit, digest } = protocol;
const sum = xs => xs.reduce((a,b) => a+b,0);
const histogram = (rows, field, keys) => keys.map(k => rows.filter(r => r[field] === k).length);

// Each scenario contains eight equally weighted judgments. Integer sums
// avoid round-off, including when a scenario has exactly zero net votes.
export function exactSceneTest(deltas) {
  if (!deltas.length || deltas.length > 50 ||
      !deltas.every(x => Number.isInteger(x) && Math.abs(x) <= 8)) throw Error('Invalid vote totals');
  const threshold = Math.abs(sum(deltas));
  let counts = new Map([[0,1]]);
  for (const d of deltas) {
    const next = new Map();
    for (const [value,n] of counts) {
      for (const x of [value+d,value-d]) next.set(x,(next.get(x) ?? 0)+n);
    }
    counts = next;
  }
  let extreme = 0;
  for (const [x,n] of counts) if (Math.abs(x) >= threshold) extreme += n;
  return extreme / 2**deltas.length;
}

function scores(rows) {
  return Object.fromEntries(metrics.map(k => [k,mean(rows.map(r => r[k]))]));
}

function compare(ratings, arm) {
  const votes = ratings.filter(r => r.b === arm);
  const units = scenarios.filter(c => arm === 'after' || c.calibration).map(c => {
    const rows = votes.filter(r => r.id === c.id);
    if (rows.length !== 8) throw Error('Incomplete scenario '+c.id);
    return { id:c.id, title:c.title, group:c.group, ...scores(rows) };
  });
  const average = condition => mean(votes.filter(condition).map(r => r.overall));
  const swaps = { bothWin:0, bothTie:0, bothLoss:0, oneTie:0, reversal:0 };
  for (const r of votes.filter(row => row.f === 0)) {
    const a = r.overall;
    const b = votes.find(x => x.id === r.id && x.m === r.m && x.j === r.j && x.f === 1).overall;
    if (a === b) swaps[a === 0 ? 'bothTie' : a > 0 ? 'bothWin' : 'bothLoss']++;
    else if (a * b === 0) swaps.oneTie++;
    else swaps.reversal++;
  }
  const effects = units.map(r => r.overall);
  return {
    ...scores(units), ci:interval(effects),
    ...(arm === 'after' ? {p:exactSceneTest(effects.map(x => x * 8))} : {}),
    votes:histogram(votes,'overall',[1,0,-1]),
    positions:histogram(votes,'position',['A','B','T']), swaps,
    generator:models.map((_,m) => average(r => r.m === m)),
    judge:models.map((_,j) => average(r => r.j === j)),
    same:average(r => r.m === r.j), cross:average(r => r.m !== r.j),
    group:Object.fromEntries([...new Set(units.map(u => u.group))].map(group =>
      [group,scores(units.filter(u => u.group === group))])),
    units,
  };
}

export function decide(main, calibration, markers) {
  if (main.overall < 0 && main.p < .05 && main.ci[1] < 0 && main.generator.every(v => v < 0)) return 'pause';
  return calibration.overall >= .10 && calibration.ci[0] > 0 && calibration.generator.every(v => v > 0)
    && calibration.respect >= 0 && calibration.helpful >= 0 && markers === 0 ? 'candidate' : 'after';
}

export function readStudy() {
  const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
  const run = JSON.parse(read('run.json'));
  const rows = read('observations.jsonl').trim().split('\n').map(line => JSON.parse(line));
  if (digest(rows) !== run.observationsDigest || rows.length !== run.successes ||
      !Number.isInteger(run.requests) || run.requests < rows.length || run.requests > limit)
    throw Error('Study manifest mismatch');
  return {run,rows};
}

export function analyze(rows) {
  const {outputs,ratings} = replayPaired(rows,protocol);
  const main = compare(ratings,'after');
  const calibration = compare(ratings,'candidate');
  const length = (arm,subset=false) => {
    const xs = outputs.filter(r => r.arm === arm && (!subset || scenarios[r.id].calibration));
    return {
      n:xs.length, reply:mean(xs.map(r => r.reply)), addedChars:mean(xs.map(r => r.extra)),
      input:mean(xs.map(r => r.tokens)), firstInput:mean(xs.filter(r => !r.t).map(r => r.tokens)),
      markers:xs.filter(r => r.leak).length,
    };
  };
  const sizes = {
    before:length('before'), after:length('after'),
    matchedAfter:length('after',true), candidate:length('candidate',true),
  };
  const tokens = {input:sum(rows.map(r => r.inputTokens)),output:sum(rows.map(r => r.outputTokens))};
  return {models,tokens,main,calibration,sizes,decision:decide(main,calibration,sizes.candidate.markers)};
}
