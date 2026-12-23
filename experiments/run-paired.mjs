import { readFileSync, existsSync, mkdirSync, appendFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export async function runPaired(dir, { models, scenarios, recordedThread, generations, judges, key, judgeKey,
  params, parse, sorted, judgePrompt, digest, limit, blindSet }) {
  const live=process.argv.includes('--live');
  const total=generations.length*3+judges.length;
  if (total>limit) throw Error('budget');
  console.log({total,limit,live});
  if(!live) return;
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
  const head=git('rev-parse','HEAD');
  if(git('status','--porcelain','--','src','experiments')) throw Error('Commit the runtime and protocol before sampling.');
  const provider=process.env.DEEPSEEK_API_KEY ? null : JSON.parse(readFileSync(join(homedir(),'.openclaw','openclaw.json'),'utf8')).models?.providers?.deepseek;
  if(provider && !['https://api.deepseek.com','https://api.deepseek.com/v1'].includes(provider.baseUrl?.replace(/\/$/,''))) throw Error('Only official DeepSeek API supported');
  const secret=process.env.DEEPSEEK_API_KEY||provider?.apiKey;
  if(!secret || typeof secret!=='string') throw Error('Missing API key');
  mkdirSync(dir,{recursive:true});
  const file=join(dir,'journal.jsonl');
  const lock=join(dir,'run.lock');
  writeFileSync(lock,String(process.pid),{flag:'wx'});
  try {
    const past=existsSync(file)?readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[];
    const start=past.filter(x=>x.kind==='start');
    const cache=new Map(past.filter(x=>x.ok).map(x=>[x.name,x]));
    if (start.some((r,i)=>r.seq!==i+1)) throw Error('Invalid sequence');
    let calls=start.length,stop=false;
    const save=x=>appendFileSync(file,JSON.stringify({...x,at:new Date().toISOString()})+'\n');
    const lookup=name=>{if(!cache.has(name))throw Error('missing '+name);return cache.get(name).value};
    async function ask(name,m,messages,judge=false){
      const body={model:models[m],...params(judge),messages};
      const hash=digest(body);
      if(cache.has(name)){
        if(cache.get(name).hash!==hash) throw Error('changed request '+name);
        return lookup(name);
      }
      for(let n=start.filter(x=>x.name===name).length;n<3;n++){
        if(stop||calls>=limit) throw Error('stopped at '+calls);
        const seq=++calls;
        save({kind:'start',name,hash,seq,head,node:process.version});
        const row={kind:'result',name,hash,seq,ok:false};
        try {
          const response=await fetch('https://api.deepseek.com/v1/chat/completions',{
            method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
            headers:{'content-type':'application/json',authorization:'Bearer '+secret},body:JSON.stringify(body)
          });
          row.status=response.status;
          if(response.ok){
            const obj=await response.json();
            row.model=obj.model;row.fingerprint=obj.system_fingerprint;row.usage=obj.usage;
            row.finish=obj.choices?.[0]?.finish_reason;
            if(row.finish==='stop'){row.value=parse(obj.choices[0].message.content,judge);row.ok=true}
          } else if(response.status<500 && response.status!==429) stop=true;
        } catch { row.failure=row.status?'format':'transport' }
        save(row);
        if(row.ok){
          cache.set(name,row);
          if(cache.size%40===0)console.log(new Date().toISOString(),cache.size,'valid',calls,'started');
          return row.value;
        }
        console.log('failure',name,row.status,row.failure,row.finish);
        if(stop)break;
        await new Promise(r=>setTimeout(r,1000*(n+1)));
      }
      stop=true;throw Error('Unable to complete '+name);
    }
    async function pool(list,task){
      let i=0;
      const workers=Array.from({length:Math.min(12,list.length)},async()=>{
        while(!stop && i<list.length)await task(list[i++]);
      });
      const failures=(await Promise.allSettled(workers)).filter(x=>x.status==='rejected');
      if(failures.length)throw failures[0].reason;
    }
    async function generate([id,m,a]){
      const c=scenarios[id],ctx=recordedThread(c,m,a);
      for(let t=0;t<3;t++)ctx.answer(t,await ask(key(c,m,a,t),m,ctx.prompt(t)));
    }
    // A single real first turn per model before fanning out.
    for(const m of [0,1]){
      const [id,,a]=generations.find(g=>g[1]===m);
      await ask(key(scenarios[id],m,a,0),m,recordedThread(scenarios[id],m,a).prompt(0));
    }
    await pool(sorted(generations,'generation'),generate);
    writeFileSync(dir+'/blind.json',JSON.stringify(blindSet(lookup)));
    console.log('blind set ready');
    await pool(sorted(judges,'judges'),async ([id,m,b,j,f])=>{
      await ask(judgeKey(scenarios[id],m,b,j,f),j,judgePrompt(lookup,id,m,b,j,f),true);
    });
    console.log({valid:cache.size,calls});
  } finally {unlinkSync(lock)}
}
