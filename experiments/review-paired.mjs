// Local-only, separate from the adoption rule. Never print the key on form generation.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { score } from './2026-12-23-dialogue/stats.mjs';

export function humanReview(url, dir, {blindSet, digest, humanOrder}, candidate, reference) {
const read = name => readFileSync(new URL(name,url),'utf8');
const rows = read('observations.jsonl').trim().split('\n').map(s => JSON.parse(s));
if (digest(rows) !== JSON.parse(read('run.json')).observationsDigest) throw Error('Dataset mismatch');
const values = new Map(rows.map(r => [r.name,r.value]));
const packet = blindSet(name => values.get(name));
mkdirSync(dir,{recursive:true});

const [input,...extra] = process.argv.slice(2);
if (input !== undefined) {
  const votes = input.toUpperCase().replaceAll('平','T').replaceAll('跳过','S');
  if (!/^[ABTS]{4}$/.test(votes) || extra.length) throw Error('Expected four choices from A/B/T/S');
  const scores = [...votes].map((v,i) => v === 'S' ? null : score(v,humanOrder[i]));
  const counts = Object.fromEntries([candidate,'tie',reference,'skip'].map((key,i) =>
    [key,scores.filter(n => n === [1,0,-1,null][i]).length]));
  const record = {packet:digest(packet),votes,scores,counts};
  writeFileSync(dir+'/human.json',JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  console.log(counts);
} else {
  const instructions = '每组 A 和 B 各代表一段连续的三轮对话。请综合自然度、连贯性和帮助程度，选出你更喜欢的一段。每组独立排列。按顺序返回四个字母（A、B、T 平、S 跳过）。';
  const groups = packet.map(({user, A, B}, i) => [
    '第 ' + (i + 1) + ' 组',
    ...user.map((line, t) => ['用户　' + line, 'A　' + A[t], 'B　' + B[t]].join('\n')),
  ].join('\n\n'));
  const file = dir + '/blind.txt';
  writeFileSync(file, [instructions, ...groups].join('\n\n────────\n\n') + '\n');
  console.log(file);
}
}
