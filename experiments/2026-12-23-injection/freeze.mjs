// Recreate both archived runtimes and verify against the immutable study file.
// --audit also checks the two post-study relationship wording corrections.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { scenarios } from './cases.mjs';

const revisions = {
  before:'b13b2dc9751f007601a9ad4cc45238b46cdfa5c4',
  after:'17d054f4a854116bcb6e72083a7709dac6bd9735',
};
const entries = {}, paragraphs = [], states = {};
function save(key, prompt) {
  assert.ok([...prompt].length <= 2400);
  assert.equal(prompt.match(/<psyche-flow>/g)?.length,1);
  assert.equal(prompt.match(/<psyche-flow-rules>/g)?.length,1);
  entries[key] = prompt.split('\n\n').map(p => {
    if (!paragraphs.includes(p)) paragraphs.push(p);
    return paragraphs.indexOf(p);
  });
}
mkdirSync('reports',{recursive:true});
function archivedRuntime(revision) {
  const dir = mkdtempSync('reports/renderer-');
  const tar = resolve(dir,'src.tar');
  execFileSync('git',['archive','-o',tar,revision,'src','package.json']);
  execFileSync('tar',['-xf',tar,'-C',dir]);
  return dir;
}
const audit=process.argv.includes('--audit');
const correction='bab5ad16ae2a8f3ed18e5f5916f53b831a40fc09';
const totals={changed:0,disagreement:0,noConflict:0,reliability:0};
for (const [arm,revision] of Object.entries(audit ? {...revisions,current:correction} : revisions)) {
  const dir=archivedRuntime(revision);
  const load = name => import(pathToFileURL(resolve(dir,'src',name+'.ts')).href);
  const {resolveConfig} = await load('config');
  const {defaultAgentState} = await load('state');
  const {applyTurn} = await load('turn');
  const {renderSplitInjection} = await load('injection');
  const {attachSnapshot} = await load('request-injection');
  const cfg=resolveConfig({timezone:'UTC',personality:'balanced',injectionMode:'standard',
    randomEventsEnabled:false,whitelist:['study']});
  const rules = new Set();
  for (const c of scenarios) {
    const start=Date.UTC(2026,11,21,c.hour);
    let state=defaultAgentState('study',cfg,start);
    for (let t=0;t<3;t++) {
      const at=start+c.gap*t*60000;
      const inputs=[];
      if (!t) {
        inputs.push({kind:'dose',at,sleep:c.sleep});
        if (Object.keys(c.affect).length) inputs.push({kind:'affectDelta',source:'self',at,deltas:c.affect});
      }
      if (c.events[t]) inputs.push({kind:'relationEvent',partnerId:'p',type:c.events[t],intensity:.85});
      const step=applyTurn(state,cfg,at,inputs);
      const id=c.id+'/'+t;
      if (arm==='before') states[id]=step.state;
      else assert.deepEqual(step.state,states[id],id);
      const split=renderSplitInjection(step.state,step.cfg,at,step.output);
      rules.add(split.rules);
      const attached=attachSnapshot({messages:[{role:'system',content:split.rules}]},split);
      assert.equal(attached.status,'attached');
      const prompt=attached.payload.messages[0].content;
      if (arm==='current') {
        const original=entries['after/'+id].map(i=>paragraphs[i]).join('\n\n');
        if (original.includes('Use tact around disagreement.')) {
          totals.disagreement++;
          if (!c.events.slice(0,t+1).includes('conflict')) totals.noConflict++;
        }
        if (original.includes('Leave commitments open until confirmed.')) totals.reliability++;
        if (original!==prompt) totals.changed++;
        assert.equal(prompt,original
          .replace('Use tact around disagreement.', 'Keep a tactful tone.')
          .replace('Leave commitments open until confirmed.', 'Allow uncertainty about their follow-through.'),id);
      } else save(arm+'/'+id,prompt);
      if (arm==='after' && c.calibration) {
        const candidate=prompt.replace('Use subtle wording.',
          'Let cues affect phrasing only. Do not project them onto the user, invent commitments, or push advice or questions after a boundary.');
        assert.notEqual(candidate,prompt);
        save('candidate/'+id,candidate);
      }
      // Pair both versions on the exact same exposure, including output effort.
      state=applyTurn(step.state,cfg,at+1000,[{kind:'output',runId:'r'+t,text:36,voice:0,media:0,sticker:0}]).state;
    }
  }
  assert.equal(rules.size,1);
}
const original=JSON.parse(readFileSync(new URL('prompts.json',import.meta.url),'utf8'));
assert.deepEqual({revisions,paragraphs,entries},original);
if (audit) console.log('Compared correction at bab5ad1 to the frozen after arm',totals);
console.log('Matched states',Object.keys(states).length,'snapshots',Object.keys(entries).length);
