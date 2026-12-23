export function mean(values) {
  if (!values.length || !values.every(Number.isFinite)) throw Error('Expected a complete finite sample');
  return values.reduce((s,x)=>s+x,0)/values.length;
}

// One observation per independent script. The same sampled index carries
// both generators, both judges and both orientations together.
export function interval(values) {
  let seed=71239;
  const random=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
  const samples=Array.from({length:20_000},()=>
    mean(values.map(()=>values[Math.floor(random()*values.length)]))
  ).sort((a,b)=>a-b);
  return [samples[499],samples[19499]];
}

export function exactFlip(values) {
  if (!values.length || values.length>20) throw Error('Expected 1–20 script means');
  const observed=Math.abs(mean(values));
  let extremes=0;
  for (let mask=0;mask<2**values.length;mask++) {
    const delta=mean(values.map((x,i)=>mask & (1<<i) ? x : -x));
    if (Math.abs(delta)>=observed-1e-12) extremes++;
  }
  return extremes/(2**values.length);
}

export const score=(choice,first)=>{
  if(!['A','B','T'].includes(choice))throw Error('Missing judge score');
  return choice==='T'?0:((choice==='A')===first?1:-1);
};

export function qualifies(primary,vsOff,leaks) {
  return primary.overall>=0.10 && primary.p<0.05 && primary.ci[0]>0
    && primary.byGenerator.every(x=>x>0) && primary.helpful>=0
    && primary.continuity>=0 && vsOff.overall>0 && leaks===0;
}
