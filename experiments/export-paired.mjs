// Reduce the private transport journal to the synthetic study observations.
import { readFileSync, writeFileSync } from 'node:fs';

export function exportStudy(url, dir, {limit, generations, judges, digest}) {
  const rows=readFileSync(dir+'/journal.jsonl','utf8').trim().split('\n').map(x=>JSON.parse(x));
  const starts=rows.filter(x=>x.kind==='start');
  const valid=rows.filter(x=>x.kind==='result' && x.ok);
  if(starts.length>limit || valid.length!==3*generations.length+judges.length ||
     starts.some((r,i)=>r.seq!==i+1 || r.head!==starts[0].head) ||
     valid.some(r=>r.name!==starts[r.seq-1].name || r.hash!==starts[r.seq-1].hash || r.finish!=='stop') ||
     new Set(valid.map(x=>x.name)).size!==valid.length) throw Error('Incomplete or mixed study');
  const data=valid.map(({name,model,hash,value,usage})=>({
    name,model,hash,value,inputTokens:usage.prompt_tokens,outputTokens:usage.completion_tokens
  })).sort((a,b)=>a.name<b.name?-1:1);
  const save=(file,s)=>writeFileSync(new URL(file,url),s+'\n',{flag:'wx'});
  save('observations.jsonl',data.map(x=>JSON.stringify(x)).join('\n'));
  save('run.json',JSON.stringify({
    commit:starts[0].head,node:starts[0].node,start:starts[0].at,end:rows.at(-1).at,
    requests:starts.length,successes:valid.length,observationsDigest:digest(data),
    fingerprints:[...new Set(valid.map(x=>x.fingerprint))]
  },null,2));
}
