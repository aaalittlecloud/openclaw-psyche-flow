import { score } from './2026-12-23-dialogue/stats.mjs';

const size = s => [...s].length;
const marker = /<\/?psyche-flow(?:-rules)?>|psyche_report/i;

// Reconstruct all model inputs against the frozen runtime. Never substitute
// a new generation for a missing value, even in the exploratory subset.
export function replayPaired(rows, {
  base, digest, first:firstArm, generations, judgeKey, judgePrompt, judges, models, scenarios,
  key, metrics, params, parse, recordedThread,
}) {
  const index = new Map(rows.map(r => [r.name, r]));
  if (index.size !== rows.length || rows.length !== generations.length * 3 + judges.length)
    throw Error('Missing or duplicate observations');
  const lookup = name => index.get(name)?.value;
  function check(name, m, messages, judge = false) {
    const r = index.get(name);
    if (!r || r.model !== models[m] || r.hash !== digest({model: models[m], ...params(judge), messages}))
      throw Error('Request mismatch ' + name);
    if (![r.inputTokens, r.outputTokens].every(n => Number.isSafeInteger(n) && n > 0))
      throw Error('Invalid usage ' + name);
    const value = parse(judge ? JSON.stringify(r.value) : r.value, judge);
    if (digest(value) !== digest(r.value)) throw Error('Noncanonical response ' + name);
    return r;
  }

  const outputs = [], ratings = [];
  for (const [id,m,arm] of generations) {
    const c = scenarios[id], ctx = recordedThread(c,m,arm);
    for (let t = 0; t < c.messages.length; t++) {
      const messages = ctx.prompt(t);
      const row = check(key(c,m,arm,t),m,messages);
      ctx.answer(t,row.value);
      outputs.push({
        split:c.split, id, m, arm, t, extra:size(messages[0].content)-size(base),
        reply:size(row.value), leak:marker.test(row.value), tokens:row.inputTokens,
      });
    }
  }
  for (const [id,m,b,j,f] of judges) {
    const c = scenarios[id];
    const row = check(judgeKey(c,m,b,j,f),j,judgePrompt(lookup,id,m,b,j,f),true);
    const first = firstArm(id,m,b,j,f);
    const scores = Object.fromEntries(metrics.map(k => [k, score(row.value[k],first)]));
    ratings.push({id,m,b,j,f,split:c.split,position:row.value.overall,...scores});
  }
  return {outputs,ratings};
}
