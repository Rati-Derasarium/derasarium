// Build the client first, then run node --import tsx scripts/practice-menus-check.mjs.
// Drive the public practice entry points with a guest browser and two in-memory game routes.
// Only loopback requests reach the network. No account, wallet, or database is involved.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import express from 'express'
import { chromium } from 'playwright-core'
import { lexiduelRouter } from '../packages/server/src/routes/lexiduel.ts'
import { spotRouter } from '../packages/server/src/routes/spot.ts'

const games = [
  ['blitz-chess', 'Chess', 5, '.chess-table__board'],
  ['checkers', 'Checkers', 6, '.checkers-table__board'],
  ['connect-4', 'Connect 4', 5, '.connect-table'],
  ['competitive-sudoku', 'Competitive Sudoku', 3, '.sudoku'],
  ['spot-the-difference', 'Spot the Difference', 3, '[data-testid="spot-board"]'],
  ['2048-blitz', '2048 Blitz', 6, '.blitz-board'],
  ['neon-snake', 'Neon Snake', 6, '.ns-board'],
  ['lexiduel', 'LexiDuel', 3, '.ld-keyboard'],
  ['memory-heist', 'Memory Heist', 7, '.heist-briefing'],
  ['prism-drop', 'Prism Drop', 3, '.prism-drop-root'],
  ['tideglass', 'Tideglass', 3, '.tg-game[data-mode="voyage"]'],
]
const dist = resolve('packages/client/dist')
const index = resolve(dist, 'index.html')
assert.ok(existsSync(index), 'Build the web client before running the menu checks')
const app = express()
app.use(express.json())
app.use('/api/lexiduel', lexiduelRouter)
app.use('/api/spot-the-difference', spotRouter)
app.use('/api', (_req, res) => res.status(401).json({}))
app.use(express.static(dist))
app.get('/games/:game/competitions', (_req, res) => res.sendFile(index))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port

async function exercise(browser, [id, title, count, game], touch) {
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    serviceWorkers: 'block',
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: touch ? 'reduce' : 'no-preference',
  })
  const errors = []
  const starts = []
  const activity = []
  const spot = id === 'spot-the-difference'
  const pendingActions = []
  try {
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.routeWebSocket('**/*', (socket) => socket.close())
    await page.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.pathname === '/api/activity' && req.method() === 'POST') activity.push(req.postDataJSON().event)
      if (url.pathname.endsWith('/practice/start') && req.method() === 'POST') starts.push(url.pathname)
      if (url.origin === origin) return route.continue()
      if (!url.pathname.startsWith('/api/')) return route.abort()
      const response = await route.fetch({ url: origin + url.pathname + url.search, maxRedirects: 0 })
      if (url.pathname === '/api/spot-the-difference/practice/start' && req.method() === 'POST') {
        // Express has allocated the session. Withhold its response until we inspect the waiting screen.
        const waiting = page.locator('.spot-waiting')
        await waiting.waitFor()
        pendingActions.push(await waiting.getByRole('button').allTextContents())
      }
      await route.fulfill({
        response,
        headers: {
          ...response.headers(),
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
        },
      })
    })
    await page.goto(origin + '/games/' + id + '/competitions', { waitUntil: 'domcontentloaded' })
    const hub = page.getByTestId('game-hub-practice-cta')
    if (touch) await hub.tap()
    else await hub.click()
    const menu = page.locator('[data-lobby="' + id + '"]')
    await menu.waitFor()
    assert.equal(await menu.locator('h1').innerText(), title)
    assert.equal(await menu.locator('.pl-modes > button, .pl-modes > details, button.tg-pick').count(), count)
    assert.equal(await menu.getByRole('button', { name: 'Challenge a friend' }).count(), 1)
    if (id !== 'tideglass') {
      const width = await menu.locator('.pl-art img').evaluate(async (img) => {
        await img.decode()
        return img.naturalWidth
      })
      assert.ok(width >= 1280, 'Full-resolution artwork failed to load')
    }

    const play = menu.locator('.pl-primary, [data-tide="voyage"]')
    async function checkLayout() {
      await page.evaluate(() => document.fonts.ready)
      const fit = await play.evaluate((button) => {
        const pane = button.closest('.practice-lobby, .tg-pane')
        const frame = pane.getBoundingClientRect()
        const box = button.getBoundingClientRect()
        return {
          fits: pane.scrollWidth <= pane.clientWidth + 1,
          visible: box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1,
          tappable: box.height >= 44 && button.contains(document.elementFromPoint(
            box.left + box.width / 2, box.top + box.height / 2,
          )),
        }
      })
      assert.deepEqual(fit, { fits: true, visible: true, tappable: true }, JSON.stringify(page.viewportSize()))
    }
    await checkLayout()
    if (touch) {
      await page.setViewportSize({ width: 640, height: 360 })
      await checkLayout()
      await page.setViewportSize({ width: 320, height: 568 })
      await checkLayout()
    }
    for (const panel of await menu.locator('details.pl-fold').all()) {
      const summary = panel.locator(':scope > summary')
      if (touch) await summary.tap()
      else await summary.press('Enter')
      assert.ok(await panel.locator(':scope > .pl-body').isVisible(), 'Disclosure should open')
      assert.ok(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Panel overflow')
      if (touch) await summary.tap()
      else await summary.press('Space')
      assert.ok(!(await panel.locator(':scope > .pl-body').isVisible()), 'Disclosure should close')
    }
    assert.ok(!activity.includes('practice_start'), 'Browsing must not count as playing')
    assert.deepEqual(starts, [], 'Browsing the menu must not start a practice session')
    if (spot && touch) {
      // Re-enter the handler in the same event turn, before React removes the button.
      await play.evaluate((button) => button.addEventListener('click', () => button.click(), { once: true }))
    }
    if (touch) await play.tap()
    else await play.press('Enter')
    await page.locator(game).first().waitFor()
    assert.equal(await menu.count(), 0)
    if (spot) assert.deepEqual(pendingActions, [[]], 'One pending start, no retry or return actions')
    assert.deepEqual(starts, ['lexiduel', 'spot-the-difference'].includes(id) ? ['/api/' + id + '/practice/start'] : [])
    assert.deepEqual(errors, [])
  } finally {
    // The Spot board starts loading both images as soon as the held response is released.
    await page.unrouteAll({ behavior: 'wait' })
    await page.close()
  }
}

let browser
let passed = 0
const failed = []
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  for (const game of games) {
    for (const touch of [false, true]) {
      const name = game[0] + (touch ? ' touch' : ' keyboard')
      try {
        await exercise(browser, game, touch)
        console.log('PASS', name)
        passed++
      } catch (error) {
        console.error('FAIL', name, error)
        failed.push(name)
      }
    }
  }
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
console.log('Practice menus', passed, 'passed,', failed.length, 'failed')
if (failed.length) process.exitCode = 1
