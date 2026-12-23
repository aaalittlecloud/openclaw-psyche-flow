import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scenarios, pairs, generations, judges, judgePrompt, humanOrder, key, recordedThread } from '../experiments/2026-12-23-injection/protocol.mjs';
import { analyze, decide, exactSceneTest, readStudy } from '../experiments/2026-12-23-injection/analysis.mjs';
import { exactFlip } from '../experiments/2026-12-23-dialogue/stats.mjs';

test('paired injection study keeps generations and scores blind and counterbalanced', () => {
  assert.deepEqual([scenarios.length,generations.length,pairs.length,judges.length],[25,120,70,280]);
  assert.equal(humanOrder.filter(Boolean).length,2);
  for (const p of pairs) for (const j of [0,1]) {
    const [one,two] = [0,1].map(f => {
      const messages = judgePrompt(k => k.includes('/before/')?'甲':k.includes('/after/')?'乙':'丙',...p,j,f);
      assert.doesNotMatch(JSON.stringify(messages),/psyche-flow|before|after|candidate|deepseek/i);
      return JSON.parse(messages[1].content);
    });
    assert.notDeepEqual(one.A,one.B);
    assert.deepEqual(two,{user:one.user,A:one.B,B:one.A});
  }
  for (const [id,m,a] of generations) {
    const c = scenarios[id], ctx = recordedThread(c,m,a);
    for (let t=0;t<3;t++) {
      const [system,...rest] = ctx.prompt(t);
      assert.equal(system.content.match(/<psyche-flow>/g)?.length,1);
      assert.equal(rest.at(-1).content,c.messages[t]);
      assert.equal(rest.length,2*t+1);
      if(t) assert.equal(rest.at(-2).content,key(c,m,a,t-1));
      ctx.answer(t,key(c,m,a,t));
    }
  }
});

test('exact grouped sign test matches enumeration and counts zero votes twice', () => {
  for (const deltas of [[0,0,0],[5,3,0,-2],[2,2,2,2],[0,-8,7,4,-3,0,1,1,6]])
    assert.equal(exactSceneTest(deltas),exactFlip(deltas));
  assert.equal(exactSceneTest(Array(25).fill(8)),2 / 2**25);
  assert.throws(()=>exactSceneTest([]));
});

test('frozen request hashes, votes and scenario-level results reproduce offline', () => {
  const {rows} = readStudy();
  const result = analyze(rows);
  assert.equal(rows.length,640);
  assert.deepEqual(result.main.votes,[80,59,61]);
  assert.deepEqual(result.calibration.votes,[28,26,26]);
  assert.deepEqual(result.main.ci,[-0.045,0.23]);
  assert.equal(result.decision,'after');
  assert.throws(()=>analyze(rows.slice(1)),/Missing/);
  assert.throws(()=>analyze([{...rows[0],hash:'mismatch'},...rows.slice(1)]),/mismatch/);
});

test('the candidate must improve both models without losing respect or utility', () => {
  const good = {overall:.15,ci:[.01,.25],generator:[.1,.2],helpful:0,respect:0};
  assert.equal(decide(good,good,0),'candidate');
  for (const delta of [{overall:.09},{ci:[0,.2]},{generator:[0,.3]},{respect:-.01},{helpful:-.01}])
    assert.equal(decide(good,{...good,...delta},0),'after');
  assert.equal(decide(good,good,1),'after');
  assert.equal(decide({overall:-.2,p:.01,ci:[-.4,-.01],generator:[-.1,-.3]},good,0),'pause');
});
