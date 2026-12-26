// splash service worker: offline resilience for the app shell, never for data.
//
// Network-first for every same-origin GET. /api/ is left alone — habit data
// must always arrive live, and the server already marks those responses
// uncacheable. The shell ('/') is kept in a local cache even though the
// server marks it no-cache: the stored copy is only ever answered while the
// network is down, never to an online request that could revalidate. Hashed
// assets are immutable on the server, so caching them is safe.

const SHELL_CACHE = 'splash-shell-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      const response = await fetch('/')
      if (response.ok) await cache.put('/', response)
      self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Habit data never rides the cache.
  if (url.pathname.startsWith('/api/')) return

  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request)
        // Store what an offline launch can reuse: the shell (navigation
        // documents) and anything the server deems storable.
        if (response.ok && (request.mode === 'navigate' || storable(response))) {
          const cache = await caches.open(SHELL_CACHE)
          await cache.put(request.clone(), response.clone())
        }
        return response
      } catch {
        const cached = await caches.match(request)
        if (cached !== undefined) return cached
        // Offline and never seen: a navigation still opens with the shell.
        if (request.mode === 'navigate') {
          const shell = await caches.match('/')
          if (shell !== undefined) return shell
        }
        return new Response('splash 离线了', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }
    })(),
  )
})

function storable(response) {
  const cc = response.headers.get('Cache-Control') ?? ''
  return !/no-store|private/i.test(cc)
}
