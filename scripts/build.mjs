import { readFileSync, writeFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const core = read('src/core.mjs').replace(/^export /gm, '');
const app = read('src/app.mjs').replace(/^import .* from '\.\/core\.mjs';\n/, '');
const html = read('src/page.html')
  .replace('/* CSS */', () => read('src/style.css'))
  .replace('/* CORE */', () => core)
  .replace('/* APP */', () => app);
if (process.argv.includes('--check')) {
  if (html !== read('FrameTally.html')) throw new Error('Run npm run build to refresh FrameTally.html');
} else {
  writeFileSync(new URL('../FrameTally.html', import.meta.url), html);
}
