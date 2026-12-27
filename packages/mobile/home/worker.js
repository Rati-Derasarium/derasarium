// The build injects VERSION and INTEGRITY. Only cache known public game assets.
const prefix = 'derasarium-player-'
const name = prefix + VERSION
const paths = Object.keys(INTEGRITY)

async function store(cache, files) {
  const results = await Promise.allSettled(files.map(async path => {
    const response = await fetch(path, { credentials: 'omit', cache: 'no-store', redirect: 'error' })
    const html = Boolean(response.headers.get('content-type')?.includes('text/html'))
    if (!response.ok || html !== (path === '/mobile/play')) throw Error('Unexpected player asset ' + path)
    const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())
    const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    if (actual !== INTEGRITY[path]) throw Error('Unexpected player asset ' + path)
    await cache.put(path, response)
  }))
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name)
    try {
      await store(cache, paths)
    } catch (error) {
      await caches.delete(name)
      throw error
    }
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

self.addEventListener('message', event => {
  const [port] = event.ports
  if (!port || event.data?.type !== 'derasarium:offline-check') return
  if (event.data.version !== VERSION) {
    port.postMessage(false)
    return
  }
  event.waitUntil((async () => {
    try {
      const repair = event.data.repair === true
      if (!repair && !await caches.has(name)) {
        port.postMessage(false)
        return
      }
      const cache = await caches.open(name)
      const present = new Set((await cache.keys()).map(request => request.url))
      const missing = paths.filter(path => !present.has(location.origin + path))
      if (repair) await store(cache, missing)
      port.postMessage(repair || missing.length === 0)
    } catch {
      port.postMessage(false)
    }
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
  if (request.method !== 'GET' || url.origin !== location.origin || url.search || !Object.hasOwn(INTEGRITY, url.pathname)) return
  event.respondWith(caches.open(name).then(async cache =>
    (await cache.match(url.pathname, { ignoreVary: true })) || fetch(request)))
})
