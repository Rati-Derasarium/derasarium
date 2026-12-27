const scope = location.origin + '/mobile/'
const scriptURL = scope + 'sw.js'
const version = document.querySelector('meta[name=derasarium-offline-version]')?.content
const hosts = ['staging.derasarium.com', 'localhost', '127.0.0.1']
const workers = hosts.includes(location.hostname) && navigator.serviceWorker
let pending = false

const offline = window.derasariumOffline = {
  state: 'preparing',
  retry: () => prepare({ repair: true }),
}

function setState(state) {
  offline.state = state
  window.dispatchEvent(new Event('derasarium:offline-state'))
}

function prepare({ repair = false, install = true } = {}) {
  if (!workers || !version || pending) return
  pending = true
  const attempt = new AbortController()
  const { signal } = attempt
  const timer = setTimeout(() => finish('failed'), 30_000)
  let probed
  let watched
  setState('preparing')

  function finish(state) {
    if (signal.aborted) return
    clearTimeout(timer)
    attempt.abort()
    pending = false
    setState(state)
  }

  function probe(worker) {
    if (worker?.scriptURL !== scriptURL || worker.state !== 'activated') return false
    if (worker === probed) return true
    probed = worker
    const { port1, port2 } = new MessageChannel()
    signal.addEventListener('abort', () => port1.close(), { once: true })
    port1.onmessage = ({ data }) => {
      if (worker === probed) finish(data === true ? 'ready' : 'failed')
    }
    try {
      worker.postMessage({ type: 'derasarium:offline-check', version, repair: repair && navigator.onLine }, [port2])
    } catch {
      finish('failed')
    }
    return true
  }

  workers.addEventListener('controllerchange', () => probe(workers.controller), { signal })
  probe(workers.controller)

  // Checking an existing worker works offline. Asking to install a worker needs a network.
  void (async () => {
    const registration = install && navigator.onLine
      ? await workers.register('/mobile/sw.js', { scope: '/mobile/', updateViaCache: 'none' })
      : await workers.getRegistration(scope + 'play')
    if (signal.aborted || probed) return
    if (registration?.scope !== scope) {
      finish('failed')
      return
    }

    function observe() {
      if (probe(workers.controller) || probe(registration.active)) return
      const worker = registration.installing ?? registration.waiting ?? registration.active
      if (!worker || worker.state === 'redundant') {
        finish('failed')
        return
      }
      if (worker === watched) return
      watched = worker
      worker.addEventListener('statechange', () => {
        if (probe(worker) || worker.state !== 'redundant') return
        observe()
      }, { signal })
    }

    registration.addEventListener('updatefound', observe, { signal })
    observe()
  })().catch(() => {
    if (!probed) finish('failed')
  })
}

if (workers && version) {
  // A slow installation can still finish after the status deadline.
  workers.addEventListener('controllerchange', () => prepare({ install: false }))
  prepare()
} else {
  setState(workers ? 'failed' : 'unsupported')
}
