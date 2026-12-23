import { initOrb } from './orb.mjs';

const $ = selector => document.querySelector(selector);
const en = document.documentElement.lang === 'en';
function legacyLinks() {
  if (['#research','#replay'].includes(location.hash)) {
    location.replace($('[data-lab]').getAttribute('href')+location.hash);
  }
}
legacyLinks();
addEventListener('hashchange',legacyLinks);

const copy=$('#copy'), command=$('code'), feedback=$('#feedback');
let timer;
copy.onclick=async()=>{
  clearTimeout(timer);
  try {
    await navigator.clipboard.writeText(command.textContent);
    feedback.textContent=en?'Copied':'已复制';
  } catch {
    const range=document.createRange();
    range.selectNodeContents(command);
    const selection=getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    feedback.textContent=en?'Selected. Copy manually.':'已选中，请手动复制';
  }
  timer=setTimeout(()=>{feedback.textContent=''},2500);
};

const [repair,contact]=__TRUST__;
function trace(points,color,dashed) {
  const x=i=>12+i*61, y=v=>164-v*196;
  const path=points.map((v,i)=>(i?'L':'M')+x(i)+' '+y(v)).join(' ');
  const last=points.at(-1);
  return '<path fill="none" stroke-linejoin="round" stroke-linecap="round" d="'+path+
    '" stroke="'+color+'" stroke-width="3.5" '+(dashed?'stroke-dasharray="6 8"':'')+'/>'+
    points.map((v,i)=>'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="5" fill="'+color+'"/>').join('')+
    '<text x="391" y="'+(y(last)+5)+'">'+last.toFixed(2)+'</text>';
}
$('#graph').innerHTML=[.2,.4,.6,.8].map(v=>'<path stroke="var(--edge)" d="M8 '+(164-v*196)+'h370"/>').join('')+
  trace(contact,'#b673d7',true)+trace(repair,'#3776ff',false);
initOrb();
