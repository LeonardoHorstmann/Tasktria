// SPDX-License-Identifier: GPL-3.0-only
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const output = join(import.meta.dirname, 'dist');
await mkdir(output, { recursive: true });
const copies = {
  '.': 'apps/web/public',
  branding: 'assets/branding',
  'modules/capacitor/index.js': 'apps/web/node_modules/@capacitor/core/dist/index.js',
  'modules/capacitor/LICENSE': 'apps/web/node_modules/@capacitor/core/LICENSE',
  'modules/core': 'packages/core/dist',
  'modules/github': 'packages/github/dist',
  'modules/local-web': 'packages/local-web/dist',
  'modules/zod/v4': 'packages/core/node_modules/zod/v4',
  'modules/zod/index.js': 'packages/core/node_modules/zod/index.js',
  'modules/zod/LICENSE': 'packages/core/node_modules/zod/LICENSE',
  LICENSE: 'LICENSE',
};
await Promise.all(Object.entries(copies).map(([destination, source]) =>
  cp(join(root, source), join(output, destination), { recursive: true, filter: path => !/\.d\.(?:ts|cts)$|\.cjs$/.test(path) }),
));

const index = join(output, 'index.html');
const html = await readFile(index, 'utf8');
const importMap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1];
if (!importMap) throw new Error('Web build is missing its import map');
const hash = createHash('sha256').update(importMap).digest('base64');
const policy = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${hash}'`,
  "img-src 'self' data:",
  "connect-src https://api.github.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
await writeFile(index, html.replace('<title>', `<meta http-equiv="Content-Security-Policy" content="${policy}">\n  <title>`));

const icons = [{ src: './branding/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }];
let iconRenderer = 'magick';
for (const [size, artSize, purpose] of [[192, 168, 'any'], [512, 448, 'any'], [512, 345, 'maskable']]) {
  const path = 'branding/icon-' + size + (purpose === 'maskable' ? '-maskable' : '') + '.png';
  const args = [
    '-background', 'none', '-density', '480', 'msvg:' + join(output, 'branding/icon.svg'), '-resize', artSize + 'x' + artSize,
    '-background', '#ffffff', '-gravity', 'center', '-extent', size + 'x' + size,
    '-alpha', 'remove', '-strip', join(output, path),
  ];
  let render = spawnSync(iconRenderer, args, { stdio: 'inherit' });
  if (render.error?.code === 'ENOENT' && iconRenderer === 'magick') {
    iconRenderer = 'convert';
    render = spawnSync(iconRenderer, args, { stdio: 'inherit' });
  }
  if (render.error?.code === 'ENOENT') break;
  if (render.error) throw render.error;
  if (render.status !== 0) throw new Error('Could not generate PWA branding icons');
  icons.push({ src: './' + path, sizes: size + 'x' + size, type: 'image/png', purpose });
}
await writeFile(join(output, 'manifest.webmanifest'), JSON.stringify({
  id: './', name: 'Tasktria', short_name: 'Tasktria', start_url: './', scope: './',
  display: 'standalone', background_color: '#f5f8fa', theme_color: '#0f766e', icons,
}, null, 2) + '\n');

const rasterPaths = new Set(icons.filter(icon => icon.type === 'image/png').map(icon => icon.src.slice(2)));
const assets = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => relative(output, join(entry.parentPath, entry.name)))
  .filter(path => path !== 'sw.js' && (/\.(?:html|js|css|svg|webmanifest)$/.test(path) || rasterPaths.has(path)))
  .sort();
const revision = createHash('sha256');
for (const path of assets) revision.update(path).update(await readFile(join(output, path)));
const template = await readFile(join(import.meta.dirname, 'service-worker.js'), 'utf8');
revision.update(template);
await writeFile(join(output, 'sw.js'), template
  .replace('__BUILD_REVISION__', revision.digest('hex'))
  .replace('/* ASSET_LIST */ []', JSON.stringify(assets)));
