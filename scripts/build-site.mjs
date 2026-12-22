// The Pages artifact contains only localized pages, including aggregate study metrics.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { messagesFor } from '../dashboard/i18n.mjs';
import { study } from '../experiments/2026-12-22-trust/study.mjs';

const read = path => readFile(path, 'utf8');
const [template, style, pkg] = await Promise.all(['dashboard/index.html', 'dashboard/style.css', 'package.json'].map(read));
const { version } = JSON.parse(pkg);
const { summary } = study();

await mkdir('dist/site', { recursive: true });
for (const [lang, name] of [['zh-CN', 'index'], ['en', 'en']]) {
  const { outputFiles } = await build({
    entryPoints: ['dashboard/app.mjs'],
    define: {
      __DASHBOARD_MESSAGES__: JSON.stringify(messagesFor(lang)),
      __STUDY__: JSON.stringify(summary),
    },
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
  });
  const page = template.replace('{{lang}}', lang).replace('{{version}}', version)
    .replace(/\{\{([^|{}]+)\|([^{}]+)\}\}/g, (_, zh, en) => lang === 'en' ? en : zh);
  if (page.includes('{{')) throw new Error('Incomplete translation');
  const html = page.replace('/* CSS */', () => style)
    .replace('/* JS */', () => outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
  await writeFile('dist/site/' + name + '.html', html);
}
