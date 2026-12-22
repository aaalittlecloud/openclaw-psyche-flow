// A single portable HTML file. No CDN, host SDK, server or browser storage.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const { outputFiles } = await build({
  entryPoints: ['dashboard/app.mjs'],
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
});
const template = await readFile('dashboard/index.html', 'utf8');
const style = await readFile('dashboard/style.css', 'utf8');
const html = template
  .replace('/* CSS */', () => style)
  .replace('/* JS */', () => outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await writeFile('dist/psyche-flow.html', html);
