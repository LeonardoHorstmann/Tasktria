// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { interopFixture } from './interop-fixture.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout, clearTimeout } from 'node:timers';

const root = resolve(import.meta.dirname, '..');
const engine = process.argv[2] ?? 'chrome';
assert.ok(['chrome', 'webkit'].includes(engine), 'Choose chrome or webkit');
const mounts = { github: 'packages/github/dist', 'local-web': 'packages/local-web/dist', core: 'packages/core/dist', zod: 'packages/core/node_modules/zod' };
const fixture = await interopFixture();
const completion = Promise.withResolvers();
let lastCheck = 'starting the browser';
let webOffline = false;
let webUpgrade = '';
const server = createServer(async (request, response) => {
  try {
    const path = request.url ?? '';
    if (request.method === 'POST' && path === '/progress') {
      let check = '';
      for await (const chunk of request) check += chunk;
      lastCheck = check;
      response.writeHead(204).end();
      return;
    }
    if (request.method === 'POST' && path === '/result') {
      let message = '';
      for await (const chunk of request) message += chunk;
      response.writeHead(204).end();
      completion.resolve(message);
      return;
    }
    if (path === '/sqlite-fixture.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(fixture.snapshots));
      return;
    }
    if (request.method === 'POST' && path === '/web-test-upgrade') {
      webUpgrade = 'complete';
      response.writeHead(204).end();
      return;
    }
    if (request.method === 'POST' && path === '/web-test-incomplete-upgrade') {
      webUpgrade = 'incomplete';
      response.writeHead(204).end();
      return;
    }
    if (request.method === 'POST' && path === '/web-test-offline') {
      webOffline = true;
      response.writeHead(204).end();
      return;
    }
    if (webOffline && path.startsWith('/web/')) {
      response.writeHead(503).end();
      return;
    }
    if (webUpgrade === 'incomplete' && path === '/web/style.css') {
      response.writeHead(503).end();
      return;
    }
    if (['/web-ui.js', '/web-ui-provider.js', '/android-bridge-provider.js'].includes(path)) {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(await readFile(join(root, 'tests', path)));
      return;
    }
    if (['/web/', '/web/index.html', '/android-preview/'].includes(path)) {
      const html = await readFile(join(root, 'apps/web/dist/index.html'), 'utf8');
      response.setHeader('Content-Type', 'text/html');
      const provider = path === '/android-preview/' ? '<script src="/android-bridge-provider.js"></script>' : '';
      response.end(html.replace('</head>', provider + '<script src="/web-ui-provider.js"></script></head>'));
      return;
    }
    if (/^\/(?:web|android-preview)\/(?:[\w-]+\/)*[\w-]+\.(?:js|svg|css|png|webmanifest)$/.test(path)) {
      const type = {
        js: 'text/javascript', svg: 'image/svg+xml', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json',
      }[path.split('.').at(-1)];
      response.setHeader('Content-Type', type);
      const body = await readFile(join(root, 'apps/web/dist', path.split('/').slice(2).join('/')));
      if (webUpgrade && path === '/web/sw.js') {
        response.end(body.toString('utf8').replace("const cacheName = prefix + '", "const cacheName = prefix + 'upgrade-" + webUpgrade + '-'));
      } else {
        response.end(body);
      }
      return;
    }
    if (path === '/' || path === '/indexeddb-contract.js') {
      response.setHeader('Content-Type', path === '/' ? 'text/html' : 'text/javascript');
      response.end(await readFile(join(root, 'tests', path === '/' ? 'browser-smoke.html' : 'indexeddb-contract.js')));
      return;
    }
    const match = /^\/(core|local-web|github|zod)\/([\w/-]+\.js)$/.exec(path);
    if (!match) throw new Error('Unknown module');
    response.setHeader('Content-Type', 'text/javascript');
    response.end(await readFile(join(root, mounts[match[1]], match[2])));
  } catch {
    response.writeHead(404).end();
  }
});
const profile = await mkdtemp(join(tmpdir(), 'tasktria-browser-'));
let browser;
let closed;
let timeout;
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const executable = engine === 'webkit' ? (process.env.PYTHON_BIN ?? 'python3') : (process.env.CHROME_BIN ?? 'google-chrome');
  const args = engine === 'webkit' ? [join(root, 'tests/webkit-smoke.py'), url, profile] : [
    '--headless', '--disable-gpu', '--disable-background-networking', '--disable-sync', '--no-first-run',
    '--disable-dev-shm-usage', '--no-proxy-server',
    '--user-data-dir=' + profile, url,
  ];
  browser = spawn(executable, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  browser.once('error', error => completion.reject(error));
  closed = new Promise(resolve => browser.once('close', code => {
    completion.reject(new Error('Browser exited with status ' + code));
    resolve();
  }));
  timeout = setTimeout(() => completion.reject(new Error('Browser checks timed out while ' + lastCheck)), 30000);
  const report = JSON.parse(await completion.promise);
  assert.ok(!report.error, report.error);
  await fixture.verify(report.interop);
  assert.equal(report.passed.length, 27);
  for (const name of report.passed) process.stdout.write('PASS ' + name + '\n');
  process.stdout.write(engine + ': ' + report.passed.length + ' browser checks passed\n');
} finally {
  clearTimeout(timeout);
  browser?.kill();
  await closed;
  fixture.close();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
