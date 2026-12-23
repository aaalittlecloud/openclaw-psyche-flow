// Offline counterfactual: feed the same synthetic replies to both renderers.
// Counts describe observable text, never the quality of newly generated replies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scenarios } from './2026-12-23-dialogue/cases.mjs';
import { generations, thread, key, digest } from './2026-12-23-dialogue/protocol.mjs';
import { recordedThread } from './2026-12-23-dialogue/recorded.mjs';
import { renderSplitInjection, moodBaselines } from '../src/injection.ts';
import { EMOTION_IDS, EMOTION_NAMES } from '../src/core/index.ts';
import { INJECTION_LIMITS } from '../src/config.ts';

const read = file => readFileSync(new URL('./2026-12-23-dialogue/'+file, import.meta.url),'utf8');
const rows = read('observations.jsonl').trim().split('\n').map(x => JSON.parse(x));
assert.equal(digest(rows), JSON.parse(read('run.json')).observationsDigest);
const replies = new Map(rows.map(r => [r.name, r.value]));

const count = xs => xs.filter(Boolean).length;
const size = text => [...text].length;
const mood = text => text.split('<psyche-flow>')[1].match(/^Mood: (.+)$/m)?.[1];
const samples = [];
for (const [id,m,arm] of generations) {
  if (arm === 'off') continue;
  const c = scenarios[id], old = recordedThread(c,m,arm);
  let core, base;
  const current = thread(c,arm,(state,cfg,now,output) => {
    core = output.core;
    base = moodBaselines(cfg);
    return renderSplitInjection(state,cfg,now,output);
  });
  for (let t = 0; t < 3; t++) {
    const [before,...history] = old.prompt(t);
    const [after,...currentHistory] = current.prompt(t);
    assert.deepEqual(currentHistory,history);
    const a = mood(before.content), b = mood(after.content);
    assert.ok(a && b);
    const deviations = EMOTION_IDS.map(k => [EMOTION_NAMES[k],core.intensities[k]-base[k]])
      .filter(([,d]) => Math.abs(d) >= 0.04);
    const reduced = deviations.filter(([,d]) => d < 0);
    const signal = Object.values(core.coreAffect).some(v => Math.abs(v) >= 0.04);
    const length = text => size(text.slice(text.indexOf('<psyche-flow-rules>')));
    assert.ok(length(after.content) <= INJECTION_LIMITS[arm]);
    samples.push({
      arm, oldChars:length(before.content), newChars:length(after.content),
      oldNeutral:signal && a.includes('all near baseline'),
      newNeutral:signal && b.includes('all near baseline'),
      below:reduced.length > 0,
      belowNamed:reduced.some(([name]) => new RegExp(name+' [a-z]+ \\((well )?below usual').test(b)),
      deviations:deviations.length,
      oldNamed:count(deviations.map(([name]) => a.includes(name+' '))),
      newNamed:count(deviations.map(([name]) => b.includes(name+' '))),
    });
    const reply = replies.get(key(c,m,arm,t));
    assert.equal(typeof reply,'string');
    old.answer(t,reply);
    current.answer(t,reply);
  }
}
for (const arm of ['lean','standard']) {
  const group = samples.filter(x => x.arm === arm);
  const total = k => group.reduce((sum,r) => sum + Number(r[k]),0);
  const avg = k => +(total(k)/group.length).toFixed(1);
  console.log({
    arm, requests:group.length, avgChars:[avg('oldChars'),avg('newChars')],
    nearBaselineDespiteAffect:[total('oldNeutral'),total('newNeutral')],
    belowBaseline:total('below'), explicitlyBelow:total('belowNamed'),
    eligible:total('deviations'), named:[total('oldNamed'),total('newNamed')],
  });
}
