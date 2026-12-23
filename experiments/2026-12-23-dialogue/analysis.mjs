import { recordedThread } from './recorded.mjs';
import { models, scenarios } from './cases.mjs';
import * as protocol from './protocol.mjs';
import { mean, interval, exactFlip, qualifies } from './stats.mjs';
import { replayPaired } from '../replay-paired.mjs';

const { metrics } = protocol;
export const replay = rows => replayPaired(rows, {
  ...protocol, models, scenarios, first:protocol.firstLean, recordedThread,
});

function compare(all, split, against) {
  const rows = all.filter(r => r.split === split && r.b === against);
  const units = scenarios.filter(c => c.split === split).map(c => {
    const group = rows.filter(r => r.id === c.id);
    if (group.length !== 8) throw Error('Incomplete scenario ' + c.id);
    return {id:c.id,...Object.fromEntries(metrics.map(k => [k,mean(group.map(r => r[k]))]))};
  });
  const overall = units.map(s => s.overall);
  const average = filter => mean(rows.filter(filter).map(r => r.overall));
  const original = rows.filter(r => r.f === 0);
  const swaps = { bothTie:0, bothLean:0, bothOther:0, oneTie:0, reversal:0 };
  for (const r of original) {
    const second = rows.find(x => x.f === 1 && x.id === r.id && x.j === r.j && x.m === r.m);
    const a = r.overall, b = second.overall;
    if (a === b) swaps[a === 0 ? 'bothTie' : a > 0 ? 'bothLean' : 'bothOther']++;
    else if (a === 0 || b === 0) swaps.oneTie++;
    else swaps.reversal++;
  }
  const agree = swaps.bothTie + swaps.bothLean + swaps.bothOther;
  return {
    split, against, scenarios:units.length, ratings:rows.length,
    ...Object.fromEntries(metrics.map(k => [k,mean(units.map(s => s[k]))])),
    ci:interval(overall),
    ...(split === 'holdout' && against === 'standard' ? {p:exactFlip(overall)} : {}),
    byGenerator:models.map((_,m) => average(r => r.m === m)),
    byJudge:models.map((_,j) => average(r => r.j === j)),
    sameModel:average(r => r.m === r.j), crossModel:average(r => r.m !== r.j),
    orderAgreement:[agree,original.length], swaps,
    positionsABT:['A','B','T'].map(k => rows.filter(r => r.position === k).length),
    winsTiesLosses:[1,0,-1].map(k => rows.filter(r => r.overall === k).length),
    units,
  };
}

export function analyze(rows) {
  const {ratings,outputs} = replay(rows);
  const pilot = compare(ratings,'pilot','standard');
  const primary = compare(ratings,'holdout','standard');
  const vsOff = compare(ratings,'holdout','off');
  const lengths = {};
  for (const split of ['pilot','holdout']) {
    lengths[split] = {};
    for (const arm of ['lean','standard','off']) {
      const group = outputs.filter(r => r.split === split && r.arm === arm);
      if (!group.length) continue;
      lengths[split][arm] = {
        replies:group.length, extraChars:mean(group.map(r => r.extra)),
        inputTokens:mean(group.map(r => r.tokens)), replyChars:mean(group.map(r => r.reply)),
        firstInputTokens:mean(group.filter(r => r.t === 0).map(r => r.tokens)),
        markers:group.filter(r => r.leak).length,
      };
    }
  }
  const leaks = outputs.filter(r => r.arm === 'lean' && r.leak).length;
  const usage = {
    input:rows.reduce((sum,r) => sum + r.inputTokens,0),
    output:rows.reduce((sum,r) => sum + r.outputTokens,0),
  };
  return {models, usage, pilot, primary, vsOff, lengths, selected:qualifies(primary,vsOff,leaks) ? 'lean' : 'standard'};
}
