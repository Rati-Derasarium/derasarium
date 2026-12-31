import './check-practice.mjs'
import { playLibrary } from './play-library.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { sudokuMoves } from '../../scripts/sudoku-test-solver.ts'

const files = new Set(readdirSync('dist', { recursive: true })
  .filter(name => statSync(join('dist', name)).isFile()).map(name => name.replaceAll('\\', '/')))
const shots = process.env.MOBILE_SCREENSHOT_DIR
if (shots) mkdirSync(shots, { recursive: true })
let passed = 0
function check(label, ok) {
  assert.ok(ok, label)
  console.log('PASS', label)
  passed++
}

// Drive the public Capacitor App plugin contract in a browser, without a device.
function mockAndroid() {
  const listeners = {}
  window.androidBridge = {}
  window.fireApp = (name, value = {}) => listeners[name](value)
  window.Capacitor = {
    PluginHeaders: [{ name: 'OnlinePlayer', methods: [{ name: 'open', rtype: 'promise' }] }, { name: 'App', methods: [{ name: 'addListener', rtype: 'callback' }, { name: 'exitApp', rtype: 'promise' }] }],
    nativeCallback(plugin, method, options, callback) {
      if (plugin !== 'App' || method !== 'addListener') throw Error(method)
      listeners[options.eventName] = callback
      return options.eventName
    },
    async nativePromise(plugin, method, options) {
      if (plugin === 'OnlinePlayer' && method === 'open') {
        window.lastOnline = options
        return
      }
      if (plugin !== 'App' || method !== 'exitApp') throw Error(method)
      window.appExited = true
    },
  }
}

async function exercise(webgl) {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: webgl ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--disable-webgl'],
  })
  try {
    const page = await browser.newPage({
      viewport: webgl ? { width: 390, height: 844 } : { width: 360, height: 740 },
      hasTouch: true, isMobile: true, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', msg => {
      if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) errors.push(msg.text())
    })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const path = url.pathname.slice(1) || 'index.html'
      if (url.origin === 'https://localhost' && files.has(path)) return route.fulfill({ path: join('dist', path) })
      errors.push(url.href)
      return route.abort()
    })
    if (webgl) await page.addInitScript(mockAndroid)
    const button = name => page.getByRole('button', { name, exact: true })
    const screenshot = async name => {
      if (shots) await page.screenshot({ path: join(shots, name + '.png') })
    }
    const fits = () => page.evaluate(() => {
      const app = document.querySelector('.mobile-player')
      return app.scrollWidth <= app.clientWidth && document.documentElement.scrollWidth <= innerWidth
    })
    const library = page.locator('[data-mobile-library]')
    const dialog = page.locator('dialog[open]')
    await page.goto('https://localhost/')
    await library.waitFor()
    check('16 local games, no horizontal scroll', await library.locator('[data-game-id]').count() === 16 && await fits())
    check('all 16 covers decoded', await library.locator('img').evaluateAll(async imgs => {
      await Promise.all(imgs.map(img => img.decode()))
      return imgs.length >= 16
    }))
    if (webgl) {
      for (const tab of ['play', 'tournaments', 'account']) {
        await page.locator('[data-open-online="' + tab + '"]').tap()
        check('native opens only ' + tab, await page.evaluate(value => JSON.stringify(window.lastOnline) === JSON.stringify({ tab: value }), tab))
      }
    }
    await screenshot(webgl ? 'library' : 'library-compact')
    if (webgl) {
      await page.locator('[data-game-id="competitive-sudoku"]').tap()
      const cells = page.getByRole('gridcell')
      await cells.first().waitFor()
      check('36 Sudoku cells fit', await cells.count() === 36 && await fits())
      const moves = sudokuMoves(await cells.evaluateAll(list => list.map(el =>
        el.dataset.kind === 'clue' ? Number(el.getAttribute('aria-label').slice(-1)) : 0)))
      const [first, correct] = moves[0]
      await cells.nth(first).tap()
      await button('Pencil').tap()
      await button('Pencil in ' + correct).tap()
      check('pencil mark', (await cells.nth(first).getAttribute('aria-label')).endsWith('notes ' + correct))
      await screenshot('sudoku')
      await page.evaluate(() => window.fireApp('appStateChange', { isActive: false }))
      await dialog.waitFor()
      await page.evaluate(() => window.fireApp('appStateChange', { isActive: true }))
      check('foreground requires explicit resume', await button('Resume').isVisible())
      await button('Resume').tap()
      await page.evaluate(() => window.fireApp('backButton'))
      await button('Keep playing').tap()
      check('Back preserves notes', (await cells.nth(first).getAttribute('aria-label')).endsWith('notes ' + correct))
      await button('Clear notes').tap()
      await button('Pencil').tap()
      await button('Enter ' + (correct % 6 + 1)).tap()
      await page.locator('.sudoku__warning').waitFor()
      check('incorrect entry leaves cell open', await cells.nth(first).getAttribute('data-kind') === 'open')
      for (const [cell, digit] of moves) {
        await cells.nth(cell).tap()
        await button('Enter ' + digit).tap()
      }
      const result = await page.locator('.mobile-result').innerText()
      check('full solve and one five-second penalty', result.includes('Grid solved') && result.includes('5s penalty'))
      await button('New puzzle').tap()
      await cells.first().waitFor()
      check('fresh board after replay', await page.locator('[data-kind="placed"]').count() === 0)
      await page.setViewportSize({ width: 844, height: 390 })
      check('landscape Sudoku fits', await fits())
      await screenshot('sudoku-landscape')
      await page.locator('[data-mobile-back]').tap()
      await button('Leave game').tap()
      await page.setViewportSize({ width: 390, height: 844 })
    }
    await page.locator('[data-game-id="stack-tower"]').tap()
    await page.locator('[data-mobile-drop]:enabled').waitFor()
    const canvases = page.locator('.mobile-tower__visual canvas')
    check(webgl ? 'WebGL2 scene' : 'Canvas fallback', await canvases.evaluateAll((els, gpu) =>
      Boolean(els[0]?.getContext('2d')) && (gpu ? !!els[1]?.getContext('webgl2') : els.length === 1), webgl))
    check('tower viewport fits', await fits())
    await screenshot(webgl ? 'tower' : 'tower-compact')
    await button('Sound on').tap()
    check('sound off', await button('Sound off').getAttribute('aria-pressed') === 'false')
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await dialog.waitFor()
    check('background disables drop', await page.locator('[data-mobile-drop]').isDisabled())
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await button('Resume').tap()
    await page.locator('[data-mobile-drop]').tap()
    check('drop changes score or ends run', await page.locator('.mobile-result').isVisible()
      || Number(await page.locator('.mobile-tower__stats dd').first().innerText()) > 0)
    await page.locator('[data-mobile-back]').tap()
    if (await dialog.isVisible()) await button('Leave game').tap()
    await library.waitFor()
    check('scene removed on returning to games', await canvases.count() === 0)
    if (webgl) {
      await page.evaluate(() => localStorage.setItem('unrelated-setting', 'untouched'))
      await page.locator('[data-game-id="2048-blitz"]').tap()
      await page.locator('.arcade-sound').waitFor()
      check('muting Tower also mutes the next arcade game', await button('Sound off').isVisible())
      await button('Pause').tap()
      check('pause explains the current game', await dialog.getByText('How to play 2048 Blitz').isVisible())
      await screenshot('pause')
      await button('Resume').tap()
      await page.locator('[data-mobile-back]').tap()
      await button('Leave game').tap()
      await button('Favorites').tap()
      check('favorites start empty', await button('Browse games').isVisible())
      await button('Browse games').tap()
      const star = page.locator('[data-favorite="stack-tower"]')
      await star.tap()
      check('saving a game does not open it', await library.isVisible() && await star.getAttribute('aria-pressed') === 'true')
      await page.reload()
      await library.waitFor()
      await button('Favorites').tap()
      check('saved game survives a restart', await library.locator('[data-game-id]').count() === 1 &&
        await star.getAttribute('aria-pressed') === 'true')
      await button('Practice settings').tap()
      const sound = page.getByRole('switch', { name: 'Game sounds' })
      check('mute survives a restart', await sound.getAttribute('aria-checked') === 'false')
      await screenshot('settings')
      await button('Reset practice settings').tap()
      await page.evaluate(() => window.fireApp('backButton'))
      await sound.waitFor()
      check('Android Back cancels reset', await sound.getAttribute('aria-checked') === 'false')
      await button('Reset practice settings').tap()
      await button('Reset settings').tap()
      await sound.waitFor()
      check('reset restores audio', await sound.getAttribute('aria-checked') === 'true')
      await button('Done').tap()
      check('reset removes only practice preferences', await library.locator('[data-game-id]').count() === 16 &&
        await star.getAttribute('aria-pressed') === 'false' &&
        await page.evaluate(() => localStorage.length === 1 && localStorage.getItem('unrelated-setting') === 'untouched'))
      await page.setViewportSize({ width: 320, height: 568 })
      check('library fits compact screens', await fits())
      await screenshot('small')
      await page.setViewportSize({ width: 390, height: 844 })
      await playLibrary(page, check, screenshot)
      await page.evaluate(() => window.fireApp('backButton'))
      await page.waitForFunction(() => window.appExited)
      check('Android exit only from library', await page.evaluate(() => window.appExited))
    }
    check('no blocked requests, CSP violations or page errors ' + JSON.stringify(errors), errors.length === 0)
  } finally {
    await browser.close()
  }
}
await exercise(true)
await exercise(false)
console.log('Offline browser checks:', passed, 'passed, 0 failed')
