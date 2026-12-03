// SPDX-License-Identifier: GPL-3.0-only
const scope = new globalThis.URL(globalThis.registration.scope);
const prefix = 'tasktria-shell:' + scope.href + ':';
const cacheName = prefix + '__BUILD_REVISION__';
const assets = new Set(/* ASSET_LIST */ [].map(path => new globalThis.URL(path, scope).href));
const start = new globalThis.URL('./index.html', scope);

globalThis.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await globalThis.caches.open(cacheName);
    try {
      await cache.addAll([...assets].map(url => new globalThis.Request(url, { cache: 'reload', credentials: 'omit' })));
    } catch (error) {
      await globalThis.caches.delete(cacheName);
      throw error;
    }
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
  const inScope = url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
  if (!inScope) return;
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === start.pathname)) {
    event.respondWith(globalThis.caches.open(cacheName).then(async cache => (await cache.match(start.href)) ?? globalThis.fetch(request)));
  } else if (assets.has(url.href)) {
    event.respondWith(globalThis.caches.open(cacheName).then(async cache => (await cache.match(request)) ?? globalThis.fetch(request)));
  }
});

globalThis.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const tabs = await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = tabs.find(tab => tab.url.startsWith(scope.href));
    if (open) await open.focus();
    else await globalThis.clients.openWindow(scope.href);
  })());
});
