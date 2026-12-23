// Local-only, separate from the adoption rule. Never print the key on form generation.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { blindSet, digest, humanOrder } from './protocol.mjs';
import { score } from './stats.mjs';

const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
const rows = read('observations.jsonl').trim().split('\n').map(s => JSON.parse(s));
if (digest(rows) !== JSON.parse(read('run.json')).observationsDigest) throw Error('Dataset mismatch');
const values = new Map(rows.map(r => [r.name,r.value]));
const packet = blindSet(name => values.get(name));
const dir = 'reports/dialogue-2026-12-23';
mkdirSync(dir,{recursive:true});

const [input,...extra] = process.argv.slice(2);
if (input !== undefined) {
  const votes = input.toUpperCase().replaceAll('平','T').replaceAll('跳过','S');
  if (!/^[ABTS]{4}$/.test(votes) || extra.length) throw Error('Expected four choices from A/B/T/S');
  const scores = [...votes].map((v,i) => v === 'S' ? null : score(v,humanOrder[i]));
  const counts = Object.fromEntries(['lean','tie','standard','skip'].map((key,i) =>
    [key,scores.filter(n => n === [1,0,-1,null][i]).length]));
  const record = {packet:digest(packet),votes,scores,counts};
  writeFileSync(dir+'/human.json',JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  console.log(counts);
} else {
  const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const body = packet.map(({user,A,B},i) =>
    '<fieldset><legend>第 '+(i+1)+' 组</legend>'+
    user.map((line,t) => '<h2>用户 · '+(t+1)+'　'+escape(line)+'</h2><section>'+
      '<p><b>A</b>'+escape(A[t])+'</p><p><b>B</b>'+escape(B[t])+'</p></section>').join('')+
    '<div>'+['A','B','平','跳过'].map((label,k) =>
      '<label><input required type="radio" name="v'+i+'" value="'+'ABTS'[k]+'">'+label+'</label>'
    ).join('')+'</div></fieldset>').join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'">
<title>四组对话 · 匿名评阅</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:4vw 4vw 140px;max-width:1060px;font:17px/1.7 system-ui;color:#192a42;background:linear-gradient(140deg,#dcecfb,#f5f5fa 55%,#dff5ef) fixed}
fieldset{margin:36px 0;padding:clamp(14px,3vw,32px);min-width:0;border:1px solid white;border-radius:28px;background:#ffffffa8;box-shadow:0 9px 40px #28487609}
legend{font-size:22px;font-weight:700}h2{font-size:17px;margin:1.2em 0 .6em}
section{display:grid;grid-template-columns:1fr 1fr;gap:12px}p{margin:0;padding:16px;border-radius:16px;background:#fff}b{display:block;color:#255d94}
div{display:flex;gap:8px;margin-top:20px;flex-wrap:wrap}label,button{padding:8px 16px;background:white;cursor:pointer;border-radius:20px}input{margin:0 6px 0 0}
label:has(:checked),button{background:#1759a4;color:white}button{font:inherit;border:none}
footer{position:fixed;bottom:0;left:0;width:100%;background:#f6faffea;backdrop-filter:blur(20px);text-align:center;padding:18px}
@media(max-width:600px){section{grid-template-columns:1fr}label{padding:6px 10px}}
</style>
<h1>四组对话</h1>每组中，A 和 B 各自代表一段连续的三轮对话。请综合自然度、连贯性和帮助程度，选出你更喜欢的一段。难分高下可选平，也可跳过。每组独立排列。<br>页面离线运行。生成结果后，把四个字母发回对话即可。T 代表平，S 代表跳过。
<form>${body}<footer><button>生成结果</button>　<output aria-live="polite"></output></footer></form>
<script>
const form=document.querySelector('form'), result=document.querySelector('output');
form.onchange=()=>{result.textContent=[...new FormData(form)].length+' / 4'};
form.onsubmit=e=>{e.preventDefault();result.textContent=[...new FormData(form).values()].join('')};
</script></html>`;
  writeFileSync(dir+'/blind.html',html);
  console.log(dir+'/blind.html');
}
