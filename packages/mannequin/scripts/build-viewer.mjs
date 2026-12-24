// Bundles viewer/main.ts (three.js included) into one self-contained page: assets/viewer.html, the page the app shows.
// The body files (assets/body-*.bin) stay separate; the app tells the page where they are (window.__MQ_ASSETS__).
// Also writes dist/playground/: the same viewer docked beside its panel, with the body files, for a browser.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = await build({
  entryPoints: [join(root, 'viewer/main.ts')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['safari15', 'chrome100'],
  write: false,
  legalComments: 'none',
});
const js = out.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<title>Mannequin</title>
<!-- three.js (MIT). Body: MakeHuman / MPFB2 data (CC0 1.0). -->
<style>html,body{margin:0;height:100%;overflow:hidden;background:#E7E0D6;touch-action:none;-webkit-user-select:none;user-select:none}canvas{display:block}</style>
</head><body><script>${js}</script></body></html>
`;
writeFileSync(join(root, 'assets/viewer.html'), html);
console.log(`assets/viewer.html ${(html.length / 1024).toFixed(0)} KB`);

const pg = join(root, 'dist/playground');
mkdirSync(pg, { recursive: true });
const page = readFileSync(join(root, 'viewer/playground.html'), 'utf8').replace('<!--VIEWER-->', () => `<script>${js}</script>`);
writeFileSync(join(pg, 'index.html'), page);
for (const b of ['feminine', 'masculine']) copyFileSync(join(root, `assets/body-${b}.bin`), join(pg, `body-${b}.bin`));
console.log(`dist/playground/index.html ${(page.length / 1024).toFixed(0)} KB (+ body files)`);
