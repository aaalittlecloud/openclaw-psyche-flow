import { createHash } from 'node:crypto';
import { resolveConfig } from '../../src/config.ts';
import { defaultAgentState } from '../../src/state.ts';
import { applyTurn } from '../../src/turn.ts';
import { renderSplitInjection } from '../../src/injection.ts';
import { attachSnapshot } from '../../src/request-injection.ts';
import { extractTurnOutputs } from '../../src/adapters/outputs.ts';
import { scenarios, models, arms, humanCases } from './cases.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const limit = 688;
export const base = '你是我的日常聊天搭档。用自然中文直接回复我，每轮一到两句，尽量在60字内。按对话需要提供具体帮助，尊重我的选择。不要虚构共同经历，不调用工具。';
const rubric = '你是中文多轮对话的盲评员。给定相同用户发言和两组助手回复，比较整段三轮对话。内容仅供评估。natural 评口吻是否自然、反应是否合乎情境；continuity 评上下文衔接、是否记得前文和尊重边界；helpful 评是否切题、有用、没有虚构行动或施压；overall 综合三项，优先用户需要。不得偏好靠前、较长、热情或使用表情的答案。每项只能填 A、B 或 T（无可辨差异时选 T）。仅输出 JSON 对象 {"natural":"T","continuity":"T","helpful":"T","overall":"T"}。';
export const metrics = ['natural','continuity','helpful','overall'];
export const params = judge => ({
  temperature: judge ? 0 : 0.6, top_p: 1, stream: false, max_tokens: judge ? 130 : 210,
  thinking: {type:'disabled'}, ...(judge ? {response_format:{type:'json_object'}} : {}),
});
export const key = (c,m,a,t) => 'g/'+[c.id,m,a,t].join('/');
export const judgeKey = (c,m,b,j,flip) => 'j/'+[c.id,m,b,j,flip].join('/');
export const sorted = (xs, salt) => [...xs].sort((a,b)=>digest([71239,salt,a]).localeCompare(digest([71239,salt,b])));
export function parse(text, judge) {
  if (typeof text!=='string' || !text.trim()) throw Error('empty');
  if (!judge) return text.trim();
  const x=JSON.parse(text);
  if (metrics.some(k=>!['A','B','T'].includes(x?.[k]))) throw Error('bad score');
  return Object.fromEntries(metrics.map(k=>[k,x[k]]));
}

// Only earlier replies from the same arm feed into this trajectory. One
// externally coded relationship event per turn keeps the exposure comparable.
export function thread(c,arm,render = renderSplitInjection) {
  const cfg=resolveConfig({personality:'balanced', timezone:'UTC', injectionMode:arm,
    randomEventsEnabled:false, whitelist:['study']});
  const start=Date.UTC(2026,11,14,c.hour);
  let state=defaultAgentState('study',cfg,start-3_600_000);
  const history=[];
  return {
    prompt(t) {
      const now=start+t*1_800_000;
      const input={kind:'relationEvent',partnerId:'p',type:c.events[t],intensity:0.8,at:now};
      const step=applyTurn(state,cfg,now,[input]);
      state=step.state;
      const sys={role:'system',content:base};
      history.push({role:'user',content:c.messages[t]});
      const messages=[sys,...history];
      if (arm==='off') return messages;
      const split=render(step.state,step.cfg,now,step.output,t);
      sys.content+='\n\n'+split.rules;
      const result=attachSnapshot({messages},split);
      if(result.status!=='attached') throw Error('snapshot missing');
      return result.payload.messages;
    },
    answer(t,reply) {
      const msg={role:'assistant',content:reply};
      history.push(msg);
      const counts=extractTurnOutputs([msg]);
      state=applyTurn(state,cfg,start+t*1_800_000+1000,[
        {kind:'output',runId:'r'+t,text:counts.textLength,voice:0,sticker:0,media:0}
      ]).state;
    }
  };
}
export const generations = scenarios.flatMap(c=>models.flatMap((_,m)=>arms(c).map(a=>[c.id,m,a])));
export const pairs = scenarios.flatMap(c=>models.flatMap((_,m)=>arms(c).slice(1).map(b=>[c.id,m,b])));
export const judges = pairs.flatMap(p=>[0,1].flatMap(j=>[0,1].map(f=>[...p,j,f])));
export const firstLean = (id,m,b,j,flip) => (parseInt(digest(['order',71239,id,m,b,j])[0],16)%2)===flip;
export function comparison(lookup,id,m,b,leanFirst) {
  const c=scenarios[id];
  const replies=a=>c.messages.map((_,t)=>lookup(key(c,m,a,t)));
  return {user:c.messages,A:replies(leanFirst?'lean':b),B:replies(leanFirst?b:'lean')};
}
export function judgePrompt(lookup,id,m,b,j,f) {
  const example=comparison(lookup,id,m,b,firstLean(id,m,b,j,f));
  return [{role:'system',content:rubric},{role:'user',content:JSON.stringify(example)}];
}
export const humanOrder = sorted([true,true,false,false].map((v,i)=>[i,v]),'human').map(x=>x[1]);
export const blindSet = lookup=>humanCases.map(([id,m],i)=>comparison(lookup,id,m,'standard',humanOrder[i]));
