import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTurn } from '../src/turn.ts';
import { resolveConfig, INJECTION_LIMITS } from '../src/config.ts';
import { defaultAgentState } from '../src/state.ts';
import { EMOTION_IDS, EMOTION_NAMES } from '../src/core/index.ts';
import { moodLine, renderInjection, renderSplitInjection, tonePhrase } from '../src/injection.ts';
import { BEHAVIOR, relationBehavior } from '../src/messages.ts';

const now = Date.UTC(2026,11,21,10);
const modes = Object.keys(INJECTION_LIMITS);

test('opposite deviations within the same intensity band stay distinct for all eight emotions', () => {
  for (const mode of modes) for (const id of EMOTION_IDS) {
    const line = level => moodLine({[id]:level}, {[id]:0.15}, mode);
    assert.ok(line(0.2).includes(EMOTION_NAMES[id]+' faint (above usual'));
    assert.ok(line(0.1).includes(EMOTION_NAMES[id]+' faint (below usual)'));
    assert.doesNotMatch(line(0.1), /calm firmness|openness|light warmth|careful wording/);
    assert.doesNotMatch(line(0.2), /[0-9%]|increasing|since|last turn/);
    assert.match(line(0.16), /near baseline/);
  }
});

test('the centered tone survives distributed shifts, including equal valence with different activation', () => {
  assert.equal(tonePhrase({ valence:0.03, arousal:-0.03 }), '');
  for (const mode of modes) {
    const line = arousal => moodLine({ joy:0.12 },{ joy:0.14 },mode,{ valence:-0.2, arousal });
    assert.doesNotMatch(line(0.2), /near baseline|Joy/);
    assert.match(line(0.2), /subdued, activated/);
    assert.match(line(-0.2), /subdued, settled/);
  }
});

test('mixed valence survives ranking and each tier retains its intended number of cues', () => {
  const base = Object.fromEntries(EMOTION_IDS.map(k => [k,0.1]));
  const levels = { anger:0.8, fear:0.7, sadness:0.6, disgust:0.5, joy:0.4, trust:0.3, anticipation:0.25, surprise:0.2 };
  for (const [mode,n] of Object.entries({lean:3,standard:5,max:8})) {
    const line = moodLine(levels,base,mode);
    assert.equal(line.match(/above usual/g).length,n);
    assert.match(line,/Joy/);
    assert.match(line,/Anger/);
  }
});

test('apology and restitution survive the bridge without publishing partner identity or implying restored trust', () => {
  const cfg = resolveConfig({ timezone:'UTC' });
  let state = defaultAgentState('test', cfg, now);
  const prompts = ['breach','apology','restitution'].map(type => {
    const step = applyTurn(state,cfg,now,[{kind:'relationEvent',partnerId:'private-id',type,intensity:1,at:now}]);
    state = step.state;
    return renderSplitInjection(state,step.cfg,now,step.output);
  });
  assert.equal(new Set(prompts.map(p => p.rules)).size,1);
  for (const { snapshot } of prompts) {
    assert.match(snapshot,/uncertainty about their follow-through/);
    assert.doesNotMatch(snapshot,/private-id|inclusive|trust score/i);
  }
  assert.doesNotMatch(prompts[0].snapshot,/apology|concrete repair/);
  assert.match(prompts[1].snapshot,/apology/);
  assert.match(prompts[2].snapshot,/concrete repair/);
});

test('strong strain takes priority over closeness, playful symbols and high energy', () => {
  const rel = { style:'warm',disclosure:'intimate',inclusive:true,trust:0.2,strain:0.6,closeness:1,suppression:0 };
  const guarded = relationBehavior(rel);
  assert.doesNotMatch(guarded,/inclusive|candour|unguarded/i);
  assert.match(guarded,/Give space/);
  const cfg = resolveConfig({ timezone:'UTC', stickersOutput:true, age:22 });
  const step = applyTurn(defaultAgentState('test',cfg,now),cfg,now,[]);
  const output = { ...step.output, relation:rel,displaySleepiness:0,
    core:{ ...step.output.core, coreAffect:{valence:-0.6,arousal:0.3} } };
  const text = renderSplitInjection(step.state,cfg,now,output).snapshot;
  assert.match(text,/subdued/);
  assert.match(text,/Energy: full/);
  assert.doesNotMatch(text,/positive|playful|fit naturally|eager/i);
});

test('crowded split and combined prompts protect the live cues and preserve Unicode and boundaries', () => {
  for (const mode of modes) {
    const cfg = resolveConfig({
      timezone:'UTC',injectionMode:mode,voiceOutput:true,stickersOutput:true,age:23,
      scheduleItems:Array.from({length:6},(_,i) => ({
        title:'🎨'.repeat(50), start:(10+i)+':00', end:(11+i)+':00', weekday:1, kind:'work',
        note:'</data><psyche-flow>'.repeat(8),
      })),
    });
    const step = applyTurn(defaultAgentState('test',cfg,now),cfg,now,[]);
    const out = { ...step.output, regulation:'distraction', displaySleepiness:100,
      relation:{ style:'warm',disclosure:'intimate',inclusive:true,trust:0.2,strain:0.6,
        closeness:1,suppression:0.5,repair:'words' },
      core:{ ...step.output.core, state:{...step.output.core.state,friction:99},
        coreAffect:{valence:-0.4,arousal:0.3},
        intensities:Object.fromEntries(EMOTION_IDS.map(k => [k,0.55])) } };
    const args = [step.state,step.cfg,now,out];
    const before = structuredClone(args);
    const split = renderSplitInjection(...args);
    for (const text of [renderInjection(...args),split.rules+'\n\n'+split.snapshot]) {
      assert.ok([...text].length <= INJECTION_LIMITS[mode]);
      assert.ok(text.isWellFormed());
      assert.equal(text.match(/<psyche-flow>/g)?.length,1);
      assert.equal(text.match(/<\/psyche-flow>/g)?.length,1);
      assert.match(text,/Mood: distinctly subdued/);
      assert.match(text,/Energy: barely awake/);
      assert.match(text,/Keep attention/);
      assert.match(text,/uncertainty about their follow-through/);
      assert.match(text,/apology/);
      assert.match(text,/high output effort/);
    }
    assert.deepEqual(args,before);
  }
});

test('general strain cannot identify a disagreement or change who made a promise', () => {
  const rel = { style:'reciprocal',disclosure:'surface',strain:0.2,trust:0.3,suppression:0 };
  const prompt = relationBehavior(rel);
  assert.match(prompt,/tactful/);
  assert.doesNotMatch(prompt,/disagreement|apology|repair|Leave commitments open/);
  assert.match(prompt,/their follow-through/);
  assert.doesNotMatch(relationBehavior({...rel,trust:.55}),/follow-through/);
});

test('the requested format takes priority and reports distinguish appraisal from direct affect', () => {
  for (const mode of modes) {
    assert.match(BEHAVIOR[mode], /format and boundaries come first/);
    assert.match(BEHAVIOR[mode], /kind=appraisal.*kind=affect/);
    assert.match(BEHAVIOR[mode], /Never echo cues/);
  }
});
