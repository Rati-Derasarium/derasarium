import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const registerSource = readFileSync(new URL('./home/register.js', import.meta.url), 'utf8')
const workerSource = readFileSync(new URL('./home/worker.js', import.meta.url), 'utf8')
const origin = 'https://staging.derasarium.com'
const scope = origin + '/mobile/'
const scriptURL = scope + 'sw.js'
const version = 'a'.repeat(20)
const flush = () => new Promise(resolve => setImmediate(resolve))

function launch({ hostname = 'staging.derasarium.com', onLine = true, supported = true } = {}) {
  const window = new EventTarget()
  const workers = new EventTarget()
  const registration = Object.assign(new EventTarget(), { scope })
  const timers = new Map()
  const attempts = []
  const states = []
  let nextTimer = 0
  workers.register = (path, settings) => new Promise((resolve, reject) => attempts.push({ path, settings, resolve, reject }))
  workers.getRegistration = async () => undefined
  const navigator = { onLine, ...(supported ? { serviceWorker: workers } : {}) }
  function worker({ state = 'activated', complete = true, repairable = false, installedVersion = version } = {}) {
    return Object.assign(new EventTarget(), {
      state, scriptURL,
      postMessage(data, [port]) {
        const matches = data.version === undefined || data.version === installedVersion
        queueMicrotask(() => port.postMessage(matches && (complete || (data.repair && repairable))))
      },
      changeState(next) {
        this.state = next
        this.dispatchEvent(new Event('statechange'))
      },
    })
  }
  function control(next) {
    workers.controller = next
    workers.dispatchEvent(new Event('controllerchange'))
  }
  window.addEventListener('derasarium:offline-state', () => states.push(window.derasariumOffline.state))
  return {
    get state() { return window.derasariumOffline?.state },
    start() {
      runInNewContext(registerSource, {
        window, navigator, location: { origin, hostname }, AbortController, Event,
        document: { querySelector: () => ({ content: version }) },
        MessageChannel: class {
          constructor() {
            this.port1 = { close() { this.onmessage = undefined } }
            this.port2 = { postMessage: data => this.port1.onmessage?.({ data }) }
          }
        },
        setTimeout(callback) { timers.set(++nextTimer, callback); return nextTimer },
        clearTimeout(id) { timers.delete(id) },
      })
    },
    retry() { window.derasariumOffline.retry() },
    expire() { for (const callback of timers.values()) callback() },
    attempts, states, worker, control, navigator, workers, registration,
  }
}

test('unsupported browsers and hosts never register', () => {
  for (const options of [{ supported: false }, { hostname: 'derasarium.com' }]) {
    const player = launch(options)
    player.start()
    assert.equal(player.state, 'unsupported')
    assert.equal(player.attempts.length, 0)
  }
})

test('offline first launch exposes retry, then waits for an activated worker', async () => {
  const player = launch({ onLine: false })
  player.start()
  await flush()
  assert.equal(player.state, 'failed')
  assert.equal(player.attempts.length, 0)
  player.navigator.onLine = true
  player.retry()
  player.retry()
  assert.equal(player.state, 'preparing')
  assert.equal(player.attempts.length, 1)
  const [attempt] = player.attempts
  assert.equal(attempt.path, '/mobile/sw.js')
  assert.equal(attempt.settings.scope, '/mobile/')
  assert.equal(attempt.settings.updateViaCache, 'none')
  const installing = player.worker({ state: 'installing' })
  player.registration.installing = installing
  attempt.resolve(player.registration)
  await flush()
  assert.equal(player.state, 'preparing')
  installing.changeState('activated')
  player.control(installing)
  await flush()
  assert.equal(player.state, 'ready')
  assert.deepEqual(player.states, ['preparing', 'failed', 'preparing', 'ready'])
})

test('registration and precache rejection have a manual recovery path', async () => {
  const player = launch()
  player.start()
  player.attempts[0].reject(Error('Script unavailable'))
  await flush()
  assert.equal(player.state, 'failed')
  player.retry()
  const installing = player.worker({ state: 'installing' })
  player.registration.installing = installing
  player.attempts[1].resolve(player.registration)
  await flush()
  installing.changeState('redundant')
  assert.equal(player.state, 'failed')
  assert.equal(player.attempts.length, 2)
})

test('slow setup has a deadline and late activation restores readiness', async () => {
  const player = launch()
  player.start()
  assert.equal(player.state, 'preparing')
  player.expire()
  assert.equal(player.state, 'failed')
  const activating = player.worker({ state: 'activating' })
  player.registration.active = activating
  player.workers.getRegistration = async () => player.registration
  player.control(activating)
  await flush()
  assert.equal(player.state, 'preparing')
  activating.changeState('activated')
  await flush()
  assert.equal(player.state, 'ready')
  assert.equal(player.attempts.length, 1)
})

test('existing complete cache stays ready through a background update', async () => {
  const player = launch()
  const active = player.worker()
  player.control(active)
  player.start()
  await flush()
  assert.equal(player.state, 'ready')
  player.registration.active = active
  player.attempts[0].resolve(player.registration)
  player.registration.installing = player.worker({ state: 'installing' })
  player.registration.dispatchEvent(new Event('updatefound'))
  player.registration.installing.changeState('redundant')
  await flush()
  assert.equal(player.state, 'ready')
})

test('an incomplete active cache needs explicit retry to repair', async () => {
  const player = launch({ onLine: false })
  player.control(player.worker({ complete: false, repairable: true }))
  player.start()
  await flush()
  assert.equal(player.state, 'failed')
  player.navigator.onLine = true
  player.retry()
  await flush()
  assert.equal(player.state, 'ready')
})

test('a complete worker for a different document generation cannot report ready', async () => {
  const player = launch({ onLine: false })
  player.control(player.worker({ installedVersion: 'b'.repeat(20) }))
  player.start()
  await flush()
  assert.equal(player.state, 'failed')
})

function workerFixture() {
  const events = new Map()
  const launchPath = '/mobile/play'
  const coverPath = '/covers/example.webp'
  const html = label => `<meta name="derasarium-offline-version" content="${label}"><link rel="manifest" href="/mobile/manifest.webmanifest"><script src="/mobile/assets/${label}.js"></script>`
  const expected = {
    [launchPath]: html(version),
    [coverPath]: 'cover A',
  }
  const payloads = new Map(Object.entries(expected))
  const contents = new Map(Object.entries(expected))
  const requests = []
  const digest = body => createHash('sha256').update(body).digest('hex')
  runInNewContext(workerSource, {
    VERSION: version, URL, location: { origin }, crypto: webcrypto,
    INTEGRITY: Object.fromEntries(Object.entries(expected).map(([path, body]) => [path, digest(body)])),
    self: { addEventListener: (name, listener) => events.set(name, listener) },
    caches: {
      has: async name => name === 'derasarium-player-' + version,
      open: async () => ({
        keys: async () => [...contents.keys()].map(path => new Request(origin + path)),
        put: async (path, response) => contents.set(path, await response.text()),
      }),
      delete: async () => contents.clear(),
    },
    fetch: async (path, options) => {
      requests.push(path)
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'error')
      assert.equal(options.cache, 'no-store')
      const headers = { 'Content-Type': path === launchPath ? 'text/html; charset=utf-8' : 'image/webp' }
      return new Response(payloads.get(path), { headers })
    },
  })
  async function dispatch(type, options = {}) {
    let pending
    events.get(type)({ ...options, waitUntil: result => { pending = result } })
    await pending
  }
  async function probe(repair, requestedVersion = version) {
    let response
    await dispatch('message', {
      data: { type: 'derasarium:offline-check', repair, version: requestedVersion },
      ports: [{ postMessage: value => { response = value } }],
    })
    return response
  }
  return { launchPath, coverPath, html, expected, contents, payloads, requests, dispatch, probe }
}

test('matching worker confirms every precached file and rejects checks for other generations', async () => {
  const { coverPath, contents, requests, probe } = workerFixture()
  assert.equal(await probe(true, 'b'.repeat(20)), false)
  assert.equal(requests.length, 0)
  contents.delete(coverPath)
  assert.equal(await probe(false), false)
  assert.equal(await probe(true), true)
  assert.equal(await probe(false), true)
  assert.deepEqual(requests, [coverPath])
})

test('repair rejects HTML from a later deployment and waits for the exact page', async () => {
  const { launchPath, html, expected, contents, payloads, probe } = workerFixture()
  contents.delete(launchPath)
  payloads.set(launchPath, html('b'.repeat(20)))
  assert.equal(await probe(true), false)
  assert.equal(contents.has(launchPath), false)
  payloads.set(launchPath, expected[launchPath])
  assert.equal(await probe(true), true)
  assert.equal(contents.get(launchPath), expected[launchPath])
})

test('install and repair reject changed stable assets', async () => {
  const { coverPath, expected, contents, payloads, dispatch, probe } = workerFixture()
  payloads.set(coverPath, 'cover B')
  await assert.rejects(dispatch('install'), /Unexpected player asset/)
  assert.equal(contents.size, 0)
  assert.equal(await probe(true), false)
  assert.equal(contents.has(coverPath), false)
  payloads.set(coverPath, expected[coverPath])
  assert.equal(await probe(true), true)
})
