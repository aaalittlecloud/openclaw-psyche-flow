import assert from 'node:assert/strict';
import test from 'node:test';
import { scenarios } from '../experiments/2026-12-23-dialogue/cases.mjs';
import {
  base, blindSet, firstLean, generations, humanOrder, judgeKey, judgePrompt, judges,
  key, limit, pairs, parse, thread,
} from '../experiments/2026-12-23-dialogue/protocol.mjs';
import { exactFlip, interval, qualifies, score } from '../experiments/2026-12-23-dialogue/stats.mjs';
import { replay } from '../experiments/2026-12-23-dialogue/analysis.mjs';

test('dialogue study covers all planned cells once within the request limit', () => {
  const names = [
    ...generations.flatMap(([id,m,a]) => [0,1,2].map(t => key(scenarios[id],m,a,t))),
    ...judges.map(([id,...rest]) => judgeKey(scenarios[id],...rest)),
  ];
  assert.deepEqual([generations.length,pairs.length,judges.length], [116,72,288]);
  assert.equal(new Set(names).size, 636);
  assert.equal(limit, 688);
  assert.ok(names.length <= limit);
  assert.throws(() => replay([]), /Missing/);
  assert.throws(() => replay(names.map(() => ({ name:'duplicate' }))), /duplicate/);
  assert.throws(() => parse('{"overall":"T"}',true), /bad score/);
});

test('three turns include only earlier replies and the current snapshot', () => {
  const c = scenarios[8];
  for (const arm of ['off','lean','standard']) {
    const ctx = thread(c,arm);
    const history = [];
    for (let t = 0; t < 3; t++) {
      const [sys,...rest] = ctx.prompt(t);
      history.push({role:'user',content:c.messages[t]});
      assert.deepEqual(rest,history);
      if (arm === 'off') assert.equal(sys.content,base);
      else for (const tag of ['<psyche-flow>','<psyche-flow-rules>']) {
        assert.equal(sys.content.split(tag).length,2);
      }
      ctx.answer(t,arm+t);
      history.push({role:'assistant',content:arm+t});
    }
  }
});

test('swapping A and B preserves exactly the same blinded comparison', () => {
  const lookup = name => name.split('/')[3] === 'lean' ? '甲' : '乙';
  for (const p of pairs) for (const j of [0,1]) {
    const both = [0,1].map(f => {
      const prompt = judgePrompt(lookup,...p,j,f);
      assert.doesNotMatch(JSON.stringify(prompt), /deepseek|standard|lean|psyche-flow/i);
      const sample = JSON.parse(prompt[1].content);
      assert.deepEqual(Object.keys(sample), ['user','A','B']);
      assert.equal(sample.A[0] === '甲', firstLean(...p,j,f));
      return sample;
    });
    assert.deepEqual(both[1], {user:both[0].user,A:both[0].B,B:both[0].A});
  }
  const packet = blindSet(lookup);
  assert.equal(packet.length,4);
  assert.deepEqual(packet.map(x => x.A[0] === '甲'),humanOrder);
  assert.equal(humanOrder.filter(Boolean).length,2);
});

test('ties, order effects and scenario-level inference retain the intended scale', () => {
  assert.equal(score('A',true),1);
  assert.equal(score('B',false),1);
  assert.equal(score('A',false),-1);
  assert.equal(score('T',true),0);
  assert.throws(() => score(undefined,true));
  assert.equal(exactFlip([0,0,0]),1);
  assert.equal(exactFlip([1,1,1,1]),0.125);
  assert.deepEqual(interval([0.5,0.5]),[0.5,0.5]);
});

test('every adoption criterion is required even with a favorable pooled score', () => {
  const ok = { overall:0.1, p:0.04, ci:[0.01,0.2], byGenerator:[0.1,0.1], helpful:0, continuity:0 };
  assert.ok(qualifies(ok,ok,0));
  for (const fail of [{overall:0.09},{p:0.05},{ci:[0,0.2]},{byGenerator:[0,0.2]},{helpful:-0.1},{continuity:-0.1}])
    assert.equal(qualifies({...ok,...fail},ok,0),false);
  assert.equal(qualifies(ok,{overall:0},0),false);
  assert.equal(qualifies(ok,ok,1),false);
});
