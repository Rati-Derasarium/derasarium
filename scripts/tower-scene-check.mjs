// Run with: node scripts/tower-scene-check.mjs
// Exercise the shipped modules offline in Chrome. Assets go through Vite's
// production URL transform, with no game service, account or database.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const input = Object.fromEntries(
  ['scene', 'scene-art', 'rules', 'index'].map((name) => [name, resolve('games/stack-tower', name + '.ts')]),
)
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  build: {
    write: false,
    assetsInlineLimit: 0,
    rolldownOptions: { input, preserveEntrySignatures: 'strict', output: { entryFileNames: '[name].js' } },
  },
})
const files = new Map(bundle.output.map((file) => [file.fileName, file.code ?? file.source]))
const styles = ['../../theme/src/theme.css', 'styles/tokens.css', 'game-loader/tower.css']
  .map((path) => readFileSync(resolve('packages/client/src', path), 'utf8'))
  .join('\n')
const fixture =
  '<!doctype html><style>' +
  styles +
  'body {margin:0} main {position:relative;width:100vw;height:100vh}</style><main></main>'
const origin = 'https://tower.invalid/'
let passed = 0
function check(test, ok) {
  assert.ok(ok, test)
  console.log('PASS', test)
  passed++
}

async function exercise(webgl) {
  const mode = webgl ? 'WebGL' : 'Canvas'
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: webgl
      ? process.env.TOWER_NATIVE_GPU
        ? []
        : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
      : ['--disable-webgl'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 510 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (e) => {
      if (e.type() === 'error' || /INVALID_OPERATION|shader error|Program Info Log/i.test(e.text()))
        errors.push(e.text())
    })
    await page.route('**/*', (route) => {
      const url = route.request().url()
      const path = url.slice(origin.length)
      if (url === origin) return route.fulfill({ contentType: 'text/html', body: fixture })
      if (!url.startsWith(origin) || !files.has(path)) {
        errors.push('Unexpected request ' + url)
        return route.abort()
      }
      const type = path.endsWith('.js') ? 'text/javascript' : 'image/' + path.split('.').pop()
      return route.fulfill({ contentType: type, body: Buffer.from(files.get(path)) })
    })
    await page.goto(origin)
    const results = await page.evaluate(async (gpu) => {
      const { TowerScene } = await import('/scene.js')
      const { artwork } = await import('/scene-art.js')
      const { TowerRun } = await import('/rules.js')
      const { preloadTower } = await import('/index.js')
      const { TowerView } = await preloadTower()
      const host = document.querySelector('main')
      const checks = []
      const verify = (label, ok) => {
        if (!ok) throw new Error(label)
        checks.push(label)
      }
      const art = Object.values(artwork())
      await Promise.all(art.map((image) => image.decode()))
      verify('local materials and panoramas decoded', art.length >= 6 && art.every((image) => image.naturalWidth))
      const renderer = new TowerScene(host)
      const layers = [...host.querySelectorAll('canvas')]
      const gl = layers[1]?.getContext('webgl2')
      verify('correct rendering path', layers.length === (gpu ? 2 : 1) && !!gl === gpu)
      const output = document.createElement('canvas')
      output.width = 320
      output.height = 200
      const ctx = output.getContext('2d', { willReadFrequently: true })
      const pixels = () => ctx.getImageData(0, 0, output.width, output.height).data
      function capture(s) {
        renderer.draw(s, true, 0, 5)
        for (const layer of layers)
          if (layer.style.visibility !== 'hidden') {
            ctx.drawImage(layer, 0, 0, output.width, output.height)
          }
        return pixels()
      }
      const changed = (a, b) => a.reduce((sum, c, i) => sum + (Math.abs(c - b[i]) > 24 ? 1 : 0), 0)
      const run = new TowerRun(71)
      const start = run.snapshot(),
        before = JSON.stringify(start)
      const first = capture(start)
      for (let i = 0; i < 55; i++) run.step()
      const aligned = capture(run.snapshot())
      verify('visible moving floor', changed(first, aligned) > 1500)
      verify('render preserves snapshot', JSON.stringify(start) === before)
      run.step(true)
      const second = run.snapshot()
      verify(
        'second axis after perfect landing',
        second.axis === 'z' && second.perfects === 1 && changed(aligned, capture(second)) > 1500,
      )
      host.style.width = '384px'
      host.style.height = '832px'
      const portrait = capture(second)
      verify(
        'portrait resize',
        layers.every((c) => c.width === 384 && c.height === 832),
      )
      const high = {
        ...second,
        blocks: second.blocks.map((b) => ({ ...b, level: b.level + 160 })),
        active: { ...second.active, level: 162 },
        last: undefined,
      }
      verify('night transition at altitude', changed(portrait, capture(high)) > 30000)
      host.removeAttribute('style')
      const classic = {
        tickCount: 42,
        score: 100,
        gameOver: false,
        blocksPlaced: 1,
        tower: [
          { level: 0, x: 490, width: 300 },
          { level: 1, x: 640.1, width: 6 },
        ],
        activeBlock: { level: 2, x: 231.75, width: 6, speed: 280, direction: 1 },
        fallingPieces: [{ x: 645, y: 25, vx: 85, width: 23, alpha: 0.77 }],
      }
      const authorityBefore = JSON.stringify(classic)
      verify('classic narrow block rendered', renderer.drawClassic(ctx, classic, false))
      const left = pixels()
      renderer.drawClassic(ctx, { ...classic, activeBlock: { ...classic.activeBlock, x: 923.1 } }, false)
      verify(
        'classic positions follow the server',
        changed(left, pixels()) > 25 && JSON.stringify(classic) === authorityBefore,
      )
      if (gl) {
        const ext = gl.getExtension('WEBGL_lose_context')
        const event = (name) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(name + ' timeout')), 5000)
            layers[1].addEventListener(
              name,
              () => {
                clearTimeout(timer)
                resolve()
              },
              { once: true },
            )
          })
        const lost = event('webglcontextlost')
        ext.loseContext()
        await lost
        const a = capture(start),
          b = capture(second)
        verify('fallback on loss', layers[1].style.visibility === 'hidden' && changed(a, b) > 1500)
        // The browser checks preventDefault after all context-lost handlers have returned.
        await new Promise(requestAnimationFrame)
        const restored = event('webglcontextrestored')
        ext.restoreContext()
        await restored
        verify('restored GPU scene', !layers[1].style.visibility && changed(capture(start), first) < 500)
      }
      renderer.dispose()
      verify('canvases released', !host.childElementCount)

      // Deliberately hold the first practice frame, then advance a known
      // number of ticks. This also makes the displayed duel binding exact.
      let time = 500
      const queue = new Map()
      let id = 0
      window.requestAnimationFrame = (fn) => {
        queue.set(++id, fn)
        return id
      }
      window.cancelAnimationFrame = (n) => queue.delete(n)
      Object.defineProperty(performance, 'now', { value: () => time })
      function frame(ms) {
        time += ms
        const callbacks = [...queue.values()]
        queue.clear()
        for (const fn of callbacks) fn(time)
      }
      const key = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }))
      const text = (name) => host.querySelector('.st-' + name).textContent
      const view = new TowerView(host, 71, () => {
        throw new Error('Unexpected result')
      })
      key('Space')
      frame(1800)
      frame(917)
      key('Space')
      frame(16)
      verify('practice clock starts on first paint', text('height') === '1 floor' && text('score') === '150')
      key('KeyP')
      frame(10000)
      verify('paused practice', !host.querySelector('.st-panel').hidden && text('height') === '1 floor')
      host.querySelector('.st-reset').click()
      frame(1000)
      verify('restart clears height and score', text('height') === '0 floors' && text('score') === '0')
      view.destroy()
      view.destroy()
      const sends = []
      const duel = new TowerView(
        host,
        71,
        () => {},
        (snapshot, tick) => {
          sends.push({ snapshot, tick })
          return sends.length
        },
      )
      const server = {
        stack: start,
        seq: 18,
        state: 'ACTIVE',
        epoch: 3,
        stackAck: 0,
        ticksRemaining: 5400,
        gameOver: false,
      }
      duel.receive(server)
      key('Space')
      verify('no input on unseen duel frame', sends.length === 0)
      frame(235)
      key('Space')
      frame(180)
      key('Space')
      verify(
        'one pending drop bound to displayed frame',
        sends.length === 1 &&
          sends[0].snapshot === server &&
          sends[0].tick === 9 &&
          text('height') === '0 floors',
      )
      duel.receive({ ...server, seq: 19, stack: second, stackAck: 1 })
      frame(20)
      verify('only acknowledged duel advances', text('height') === '1 floor' && text('score') === '150')
      duel.destroy()
      verify('views leave no animation or attached nodes', !queue.size && !host.childElementCount)
      return checks
    }, webgl)
    for (const name of results) check(mode + ' ' + name, true)
    check(mode + ' no browser, shader or asset errors ' + errors.join(', '), !errors.length)
  } finally {
    await browser.close()
  }
}
await exercise(true)
await exercise(false)
console.log('Stack Tower browser:', passed, 'passed, 0 failed')
