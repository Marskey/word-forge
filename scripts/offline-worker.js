// The production build injects a versioned list of public files only.
/* global self, caches, Request, URL, fetch, __APP_BUILD__ */
const { cacheName, files } = __APP_BUILD__
const paths = new Set(files)

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(files.map(path => new Request(path, { cache: 'reload' })))))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('wordforge-shell-') && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  const path = request.mode === 'navigate' && /^\/(?:words(?:\/[^/]+)?|study|discover|settings|account)?\/?$/.test(url.pathname)
    ? '/index.html' : url.pathname
  if (!paths.has(path)) return
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(path)) ?? fetch(request)))
})
