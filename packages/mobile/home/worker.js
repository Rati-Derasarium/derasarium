// The build injects VERSION and FILES. Only cache known public game assets.
const prefix = 'derasarium-player-'
const name = prefix + VERSION
const paths = new Set(FILES)

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name)
    await Promise.all(FILES.map(async path => {
      const response = await fetch(path, { credentials: 'omit', cache: 'reload', redirect: 'error' })
      const html = Boolean(response.headers.get('content-type')?.includes('text/html'))
      if (!response.ok || html !== (path === '/mobile/play')) throw Error('Unexpected player asset ' + path)
      if (html && !(await response.clone().text()).includes('/mobile/manifest.webmanifest')) throw Error('Unexpected page')
      await cache.put(path, response)
    }))
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== name) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.mode === 'navigate' && request.method === 'GET' && url.origin === location.origin && url.pathname === '/mobile/online') {
    // Never persist a session or a private page. A failed navigation can still open practice.
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => Response.redirect(location.origin + '/mobile/play', 302)))
    return
  }
  if (request.method !== 'GET' || url.origin !== location.origin || url.search || !paths.has(url.pathname)) return
  event.respondWith(caches.open(name).then(async cache =>
    (await cache.match(url.pathname, { ignoreVary: true })) || fetch(request)))
})
