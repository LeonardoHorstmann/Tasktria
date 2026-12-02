// SPDX-License-Identifier: GPL-3.0-only
const scope = globalThis.registration.scope;
const prefix = 'tasktria-shell:' + scope + ':';
const cacheName = prefix + '__BUILD_REVISION__';
const assets = new Set(/* ASSET_LIST */ [].map(path => new globalThis.URL(path, scope).href));
const start = new globalThis.URL('./index.html', scope).href;

globalThis.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await globalThis.caches.open(cacheName);
    await cache.addAll([...assets].map(url => new globalThis.Request(url, { cache: 'reload', credentials: 'omit' })));
    // Switch only after the whole build is available. Open pages decide when to reload.
    await globalThis.skipWaiting();
  })());
});

globalThis.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await globalThis.caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => globalThis.caches.delete(name)));
    await globalThis.clients.claim();
  })());
});

globalThis.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization')) return;
  const url = new globalThis.URL(request.url);
  const appRoot = new globalThis.URL(scope);
  const inScope = url.origin === appRoot.origin && url.pathname.startsWith(appRoot.pathname);
  if (!inScope) return;
  if (request.mode === 'navigate' && !url.search && (url.href === scope || url.href === start)) {
    event.respondWith(globalThis.caches.open(cacheName).then(async cache => (await cache.match(start)) ?? globalThis.fetch(request)));
  } else if (assets.has(url.href)) {
    event.respondWith(globalThis.caches.open(cacheName).then(async cache => (await cache.match(request)) ?? globalThis.fetch(request)));
  }
});
