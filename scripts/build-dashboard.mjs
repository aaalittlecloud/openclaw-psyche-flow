// Two portable HTML files, one per language. No CDN, host SDK, server or browser storage.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { messagesFor } from '../dashboard/i18n.mjs';

const style = await readFile('dashboard/style.css', 'utf8');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const targets = [
  { lang: 'zh-CN', template: 'dashboard/index.zh-CN.html', out: 'showcase/psyche-flow.zh-CN.html' },
  { lang: 'en', template: 'dashboard/index.en.html', out: 'showcase/psyche-flow.en.html' },
];

await mkdir('showcase', { recursive: true });
for (const { lang, template, out } of targets) {
  const { outputFiles } = await build({
    entryPoints: ['dashboard/app.mjs'],
    define: { __DASHBOARD_MESSAGES__: JSON.stringify(messagesFor(lang)) },
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
  });
  const html = (await readFile(template, 'utf8'))
    .replace('{{version}}', version)
    .replace('/* CSS */', () => style)
    .replace('/* JS */', () => {
      const js = outputFiles[0].text;
      return js.replace(/<\/script/gi, '<\\/script');
    });
  await writeFile(out, html);
}
