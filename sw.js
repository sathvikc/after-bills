import { APP_SHELL, APP_VERSION } from './src/js/shell.js';

const scope = self.registration.scope;
const prefix = `after-bills:${scope}:`;
const cacheName = prefix + APP_VERSION;
const index = new URL('./index.html', scope).href;
const shell = new Set(APP_SHELL.map(asset => new URL(asset, scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    [...shell].map(url => new Request(url, { cache: 'reload' }))
  )));
});

self.addEventListener('message', event => {
  if (event.data === 'activate-update') void self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  const navigation = event.request.mode === 'navigate';
  const asset = navigation ? url.origin + url.pathname : url.href;

  if (!shell.has(asset)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);

    return (await cache.match(navigation ? index : asset)) ?? fetch(event.request);
  })());
});
