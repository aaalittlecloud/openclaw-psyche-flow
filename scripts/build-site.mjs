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
const groupNames = {
  basic: ['基础人格', 'Basic profiles'], character: ['角色人格', 'Character personas'],
};
const FEATURED_GROUPS = {
  'zh-CN': [
    ['basic', ['balanced', 'moderate'], '基础人格', '稳定起点'],
    ['western', ['hamlet', 'sherlock'], '西方名著', '经典人物'],
    ['chinese', ['cao_cao', 'wukong'], '中国名著', '熟悉的文学形象'],
    ['screen', ['gao_qi_qiang', 'zhen_huan'], '现代影视', '影视角色'],
    ['virtual', ['doraemon', 'pikachu'], '现代虚拟形象', '动画与虚拟角色'],
    ['ai', ['chatgpt_long', 'deepseek_fish'], 'AI 与网络形象', '当代网络角色'],
  ],
  en: [
    ['basic', ['balanced', 'moderate'], 'Basic personalities', 'Stable starting points'],
    ['western', ['hamlet', 'sherlock'], 'Western classics', 'Classic figures'],
    ['chinese', ['cao_cao', 'wukong'], 'Chinese classics', 'Familiar literary figures'],
    ['screen', ['spider_man', 'tony_stark'], 'Modern screen', 'Film and television'],
    ['virtual', ['elsa', 'sponge_bob'], 'Modern virtual icons', 'Animation and virtual characters'],
    ['popular', ['batman', 'pikachu'], 'Popular icons', 'Widely recognized figures'],
  ],
};
function personaRows(en) {
  const columns = 4;
  let html = '';
  for (const [kind, ids, title, note] of FEATURED_GROUPS[en ? 'en' : 'zh-CN']) {
    const names = [...ids].sort().map(id => {
      const entry = personas[id];
      const fallback = kind === 'basic' ? (basicNames[id] || styleNames[id]) : null;
      return entry?.label || (fallback ? fallback[en ? 0 : 1] : id);
    }).sort((a, b) => a.localeCompare(b, en ? 'en' : 'zh-CN', { sensitivity: 'base' }));
    const cells = [`<th scope="row"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></th>`, ...names.map(name => `<td>${escapeHtml(name)}</td>`)];
    while (cells.length < columns) cells.push('<td aria-hidden="true"></td>');
    html += `<tr class="persona-category persona-${kind}">${cells.join('')}</tr>`;
  }
  return html;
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
