// Build standalone bilingual pages for GitHub Pages and offline use.
import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { messagesFor } from '../website/lab/i18n.mjs';

import { trustChart } from '../website/trust-chart.mjs';

const read = path => readFile(path, 'utf8');
const { version } = JSON.parse(await read('package.json'));

// Keep the public directory generated from the same source tables as the runtime.
// Parsing the small literal tables avoids loading the TypeScript runtime during a
// static Pages build and keeps the build lightweight on constrained hosts.
const profileSource = await read('src/core/config.ts');
const personaSource = await read('src/persona.ts');
const profileIds = [...profileSource.matchAll(/'([a-z][a-z0-9_]*)'/g)].map(m => m[1]).filter(id => ['moderate','balanced','resilient','reactive','steady','sensitive'].includes(id));
const vectorPattern = 'openness\\s*:\\s*(-?\\d+(?:\\.\\d+)?),\\s*conscientiousness\\s*:\\s*(-?\\d+(?:\\.\\d+)?),\\s*extraversion\\s*:\\s*(-?\\d+(?:\\.\\d+)?),\\s*agreeableness\\s*:\\s*(-?\\d+(?:\\.\\d+)?),\\s*neuroticism\\s*:\\s*(-?\\d+(?:\\.\\d+)?)';
const parseVector = values => ({ openness: Number(values[0]), conscientiousness: Number(values[1]), extraversion: Number(values[2]), agreeableness: Number(values[3]), neuroticism: Number(values[4]) });
const profiles = {};
for (const match of profileSource.matchAll(new RegExp(`(?:^|\\n)\\s{2}(${profileIds.join('|')})\\s*:\\s*\\{\\s*${vectorPattern}`, 'g'))) profiles[match[1]] = parseVector(match.slice(2, 7));
profiles.balanced ||= { openness: 0, conscientiousness: 0, extraversion: 0, agreeableness: 0, neuroticism: 0 };
const personas = {};
for (const match of personaSource.matchAll(new RegExp(`(?:^|\\n)\\s{2}([a-z][a-z0-9_]*)\\s*:\\s*\\{\\s*(?:label:\\s*(?:'([^']*)'|"([^"]*)")\\s*,\\s*)?vector:\\s*\\{\\s*${vectorPattern}`, 'g'))) {
  personas[match[1]] = { label: match[2] || match[3] || null, vector: parseVector(match.slice(4, 9)) };
}
const personaIds = [...profileIds, ...Object.keys(personas)];
for (const id of profileIds) personas[id] = { label: null, vector: profiles[id] };
const personaTableStart = personaSource.indexOf('export const PERSONAS');
const personaTableEnd = personaSource.indexOf('\n});\n\n/** The complete closed list', personaTableStart);
const personaTableSource = personaSource.slice(personaTableStart, personaTableEnd > personaTableStart ? personaTableEnd : undefined);
const declaredPersonaIds = [...personaTableSource.matchAll(/^\s{2}([a-z][a-z0-9_]*)\s*:/gm)].map(match => match[1]);
const expectedPersonaIds = [...profileIds, ...declaredPersonaIds];
if (personaIds.length !== new Set(expectedPersonaIds).size || personaIds.some(id => !personas[id] || Object.values(personas[id].vector).some(value => !Number.isFinite(value)))) {
  throw new Error(`Persona table parse incomplete: expected ${new Set(expectedPersonaIds).size}, got ${personaIds.length}`);
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const basicNames = {
  moderate: ['Moderate', '中等'], balanced: ['Balanced', '均衡'], resilient: ['Resilient', '韧性'],
  reactive: ['Reactive', '敏感反应'], steady: ['Steady', '稳定'], sensitive: ['Sensitive', '细腻'],
};
const styleNames = {
  optimistic: ['Optimistic', '乐观'], calm: ['Calm', '平静'], bold: ['Bold', '果敢'], gentle: ['Gentle', '温和'],
  curious: ['Curious', '好奇'], diligent: ['Diligent', '勤勉'], sociable: ['Sociable', '社交'], withdrawn: ['Withdrawn', '内敛'],
  emotional: ['Emotional', '感受性'], fiery: ['Fiery', '热烈'], composed: ['Composed', '沉着'], adventurous: ['Adventurous', '冒险'],
};
const FEATURED_PERSONAS = {
  'zh-CN': [
    'balanced', 'batman', 'cao_cao', 'chatgpt_long', 'data', 'deepseek_fish',
    'doraemon', 'duolingo', 'garfield', 'gojo', 'hamlet', 'li_yun_long',
    'luo_tianyi', 'mario', 'moderate', 'naruto', 'neo', 'pikachu', 'sherlock',
    'spider_man', 'sponge_bob', 'superman', 'tony_stark', 'wukong', 'zhen_huan',
  ],
  en: [
    'balanced', 'batman', 'cao_cao', 'chatgpt_long', 'data', 'deepseek_fish',
    'doraemon', 'elsa', 'garfield', 'gojo', 'hamlet', 'mario', 'moderate', 'naruto', 'neo',
    'pikachu', 'sherlock', 'sponge_bob', 'spider_man', 'superman', 'tony_stark',
    'walter_white', 'wednesday', 'wukong', 'zelda',
  ],
};
const FEATURED_NAMES = {
  'zh-CN': {
    balanced: '平衡', moderate: '适中', batman: '蝙蝠侠', cao_cao: '曹操', chatgpt_long: 'ChatGPT 龙娘',
    data: 'Data', deepseek_fish: '蓝色大肥鱼', doraemon: '哆啦A梦', duolingo: '多邻国 Duo', garfield: '加菲猫',
    gojo: '五条悟', hamlet: 'Hamlet', li_yun_long: '李云龙', luo_tianyi: '洛天依', mario: '马里奥',
    naruto: '鸣人', neo: 'Neo', pikachu: '皮卡丘', sherlock: 'Sherlock Holmes', spider_man: '蜘蛛侠',
    sponge_bob: '海绵宝宝', superman: '超人', tony_stark: '钢铁侠', wukong: '孙悟空', zelda: 'Zelda', zhen_huan: '甄嬛',
  },
  en: {
    balanced: 'Balanced', moderate: 'Moderate', batman: 'Batman', cao_cao: 'Cao Cao', chatgpt_long: 'ChatGPT',
    data: 'Data', deepseek_fish: 'DeepSeek', doraemon: 'Doraemon', elsa: 'Elsa', garfield: 'Garfield', gojo: 'Satoru Gojo',
    hamlet: 'Hamlet', mario: 'Mario', naruto: 'Naruto Uzumaki', neo: 'Neo', pikachu: 'Pikachu',
    sherlock: 'Sherlock Holmes', sponge_bob: 'SpongeBob', spider_man: 'Spider-Man', superman: 'Superman',
    tony_stark: 'Tony Stark', walter_white: 'Walter White', wednesday: 'Wednesday Addams', wukong: 'Sun Wukong', zelda: 'Zelda',
  },
};
function personaRows(en) {
  const columns = 5;
  const lang = en ? 'en' : 'zh-CN';
  const names = FEATURED_PERSONAS[lang].map(id => FEATURED_NAMES[lang][id] ?? personas[id]?.label ?? id)
    .sort((a, b) => a.localeCompare(b, lang, { sensitivity: 'base' }));
  const rows = [];
  for (let i = 0; i < names.length; i += columns) rows.push(`<tr>${names.slice(i, i + columns).map(name => `<td>${escapeHtml(name)}</td>`).join('')}</tr>`);
  return rows.join('');
}

const theme = await read('website/theme.js');
const common = await read('website/theme.css');
const toggle = `<button id="theme" data-mode="auto" aria-label="{{主题|Theme}}"><svg viewBox="0 0 24 24" aria-hidden="true">
<g class="auto"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/></g>
<path class="dark" d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>
<g class="light"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/></g>
</svg><output aria-live="polite"></output></button>`;
await mkdir('dist/site', { recursive: true });
const cloud = await read('website/cloud.svg');
await writeFile('dist/site/cloud.svg', cloud);
await cp('website/chat', 'dist/site/chat', { recursive: true });
const chart = trustChart();
for (const lab of [false,true]) {
  const dir = lab ? 'website/lab' : 'website';
  const template = (await read(dir + '/index.html'))
    .replace('<!-- CLOUD -->', () => cloud.replace('<svg ', '<svg aria-hidden="true" '))
    .replace('<!-- TRUST -->', () => chart);
  const style = await read(dir + '/style.css');
  for (const lang of ['zh-CN','en']) {
    const en = lang === 'en';
    const name = lab ? (en ? 'lab' : 'lab-zh') : (en ? 'index' : 'zh');
    const { outputFiles } = await build({
      entryPoints: [dir + (lab ? '/app.mjs' : '/home.mjs')],
      define: lab ? {
        __DASHBOARD_MESSAGES__: JSON.stringify(messagesFor(lang)),
      } : {},
      bundle:true, write:false, platform:'browser', target:'es2022', minify:true, legalComments:'none',
    });
    const page = template.replace('<!-- PERSONAS -->', () => personaRows(en))
      .replace('/* SWITCH */',toggle).replace('{{lang}}',lang)
      .replace('{{version}}',version).replace(/\{\{([^|{}]+)\|([^{}]+)\}\}/g,(_,zh,english)=>en ? english : zh);
    if (page.includes('{{')) throw new Error('Incomplete translation');
    const html = page.replace('/* CSS */',()=>style+'\n'+common)
      .replace('/* THEME */',()=>theme)
      .replace('/* JS */',()=>outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
    await writeFile('dist/site/'+name+'.html',html);
  }
}

// Preserve previously published English bookmarks, including #research.
for (const [old, target] of [['en','index'], ['lab-en','lab']]) {
  const redirect = `<!doctype html><html lang="en"><meta charset="utf-8"><title>PsycheFlow</title>
<script>location.replace('./${target}.html'+location.search+location.hash)</script>
<a href="./${target}.html">PsycheFlow</a></html>`;
  await writeFile('dist/site/'+old+'.html',redirect);
}
