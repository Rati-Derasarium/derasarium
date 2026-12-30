import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { sudokuMoves } from '../../scripts/sudoku-test-solver.ts'

const root = fileURLToPath(new URL('.', import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), 'derasarium-mobile-accessibility-'))
let server
let httpServer
let browser
let passed = 0
let failed = 0

try {
  httpServer = createHttpServer()
  server = await createServer({
    root,
    configFile: false,
    envDir: false,
    plugins: [react()],
    publicDir: fileURLToPath(new URL('../client/public', import.meta.url)),
    cacheDir,
    server: { middlewareMode: true, ws: { server: httpServer }, watch: null },
  })
  httpServer.on('request', server.middlewares)
  httpServer.listen(0, '127.0.0.1')
  await once(httpServer, 'listening')
  const site = 'http://127.0.0.1:' + httpServer.address().port
  const origin = new URL(site).origin
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--enable-pinch'],
  })

  async function check(label, run, options = {}) {
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
      // Vite's development entry injects a React refresh preamble.
      bypassCSP: true,
      ...options,
    })
    const errors = []
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(error.message))
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      errors.push('Unexpected request to ' + url.origin)
      return route.abort()
    })
    try {
      await page.goto(site)
      await page.locator('[data-mobile-library]').waitFor()
      await run(page)
      assert.deepEqual(errors, [])
      passed++
      console.log('PASS', label)
    } catch (error) {
      failed++
      console.error('FAIL', label, error.message, ...errors)
    } finally {
      await context.close()
    }
  }

  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const focused = element => element.evaluate(node => node === document.activeElement)
  const expectFocus = async (element, message) => assert.equal(await focused(element), true, message)
  const fits = page => page.locator('.mobile-player').evaluate(app =>
    app.scrollWidth <= app.clientWidth && document.documentElement.scrollWidth <= innerWidth)

  const viewportScale = page => page.evaluate(() => visualViewport.scale)
  const nextFrame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => done())))

  async function pinchOut(page, target, onFirstContact) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    assert.ok(box)
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    // Leave room for Chrome's minimum pinch span and stay within the viewport.
    const spread = Math.min(145, x - 8, page.viewportSize().width - x - 8)
    const contacts = distance => [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }]
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    try {
      const start = contacts(10)
      await touch('touchStart', start.slice(0, 1))
      await onFirstContact?.()
      await touch('touchStart', start)
      for (let distance = 15; distance <= spread; distance += 5) {
        await touch('touchMove', contacts(distance))
      }
    } finally {
      await nextFrame(page)
      await touch('touchEnd', [])
      await cdp.detach()
    }
    await nextFrame(page)
  }

  await check('Settings confines keyboard focus and returns it to the settings control', async page => {
    const settings = button(page, 'Practice settings')
    await settings.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Practice settings' })
    await dialog.waitFor()
    for (let step = 0; step < 5; step++) {
      await page.keyboard.press('Tab')
      // Native modal tab order can also visit the browser chrome.
      assert.ok(await dialog.evaluate(node => node.contains(document.activeElement) ||
        document.activeElement === document.body))
    }
    const opener = button(page, 'Reset practice settings')
    await opener.focus()
    await page.keyboard.press('Space')
    await expectFocus(button(page, 'Cancel'), 'The reset confirmation should focus Cancel')
    await page.keyboard.press('Escape')
    await dialog.waitFor()
    await expectFocus(opener, 'Dismissing the reset confirmation should return to its trigger')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await expectFocus(settings, 'Closing settings should return to the settings control')
  })

  await check('Game entry, pause, leave and return keep keyboard focus in context', async page => {
    const checkers = button(page, 'Play Checkers')
    await checkers.focus()
    const savedScroll = await page.locator('.mobile-player').evaluate(node => node.scrollTop)
    await page.keyboard.press('Enter')
    const back = button(page, 'Back to games')
    await expectFocus(back, 'Game entry should focus the back button')
    const pause = button(page, 'Pause')
    await pause.focus()
    await page.keyboard.press('Enter')
    await expectFocus(button(page, 'Resume'), 'Pause should focus Resume')
    await page.keyboard.press('Escape')
    await expectFocus(pause, 'Resuming should return to Pause')
    await back.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expectFocus(back, 'Cancelling leave should return to Back to games')
    await page.keyboard.press('Enter')
    await button(page, 'Leave game').click()
    await expectFocus(checkers, 'Leaving should return to the originating game')
    assert.equal(await page.locator('.mobile-player').evaluate(node => node.scrollTop), savedScroll)
    assert.ok(await checkers.evaluate(node => {
      const box = node.getBoundingClientRect()
      const header = document.querySelector('.mobile-top').getBoundingClientRect()
      return box.bottom > header.bottom && box.top < innerHeight
    }))
  })

  await check('Narrow portrait reflows and remains zoomable', async page => {
    assert.ok(await fits(page), 'Practice library must not scroll horizontally')
    const controls = page.locator('.mobile-library button, .mobile-library-tools button')
    assert.ok(await controls.evaluateAll(nodes => nodes.every(node => {
      const { width, height } = node.getBoundingClientRect()
      return width >= 44 && height >= 44
    })), 'Library controls should provide at least 44 by 44 CSS pixels each')
    await pinchOut(page, page.getByRole('group', { name: 'Filter games' }))
    await page.waitForFunction(() => visualViewport.scale > 1.2)
    assert.ok(await page.locator('[data-mobile-library]').isVisible(), 'Pinching should keep the library open')
  }, { viewport: { width: 244, height: 640 } })

  await check('Pinch zoom cancels a 2048 swipe before moving any tiles', async page => {
    await button(page, 'Play 2048 Blitz').tap()
    const board = page.locator('.arcade-blitz-board')
    const tiles = board.locator('.blitz-tile')
    await tiles.first().waitFor()
    const layout = () => tiles.evaluateAll(nodes => nodes.map(node =>
      [node.textContent, node.style.getPropertyValue('--blitz-row'), node.style.getPropertyValue('--blitz-col')]))
    const before = await layout()
    await pinchOut(page, board)
    await page.waitForFunction(() => visualViewport.scale > 1.2)
    assert.deepEqual(await layout(), before, 'Browser pinch should cancel any pending move')
  }, { viewport: { width: 430, height: 844 } })

  await check('Stack Tower preserves immediate touch drops and reserves the stage for play', async page => {
    await button(page, 'Play Stack Tower').tap()
    await page.waitForFunction(() => document.querySelector('[data-mobile-drop]')?.disabled === false)
    const stage = page.locator('.mobile-tower__visual')
    const policy = await stage.evaluate(node => getComputedStyle(node).touchAction)
    await pinchOut(page, stage, async () => {
      assert.ok(await page.locator('.mobile-tower').evaluate(node =>
        node.querySelector('.mobile-result') || node.querySelector('.mobile-tower__feedback')?.textContent))
    })
    assert.equal(await viewportScale(page), 1, 'A two-contact gesture starting on the drop surface must not zoom')
    assert.equal(policy, 'none', 'The immediate drop surface must reserve touch input')
  })

  await check('Tideglass offers touch and keyboard input with a reversible first move', async page => {
    await button(page, 'Play Tideglass').tap()
    await page.locator('[data-tide="voyage"]').tap()
    const field = page.locator('[data-tide-board]')
    const beacon = page.locator('[data-beacon]').first()
    await beacon.waitFor()
    assert.equal(await field.evaluate(node => getComputedStyle(node).touchAction), 'none')
    assert.match(await beacon.getAttribute('aria-label'), /beacon/i)
    const undo = page.locator('[data-tide="undo"]')
    assert.ok(await undo.isDisabled())
    await beacon.tap()
    assert.ok(await undo.isEnabled())
    await undo.tap()
    assert.ok(await undo.isDisabled())
    await beacon.focus()
    await page.keyboard.press('Enter')
    assert.ok(await undo.isEnabled())
  }, { viewport: { width: 390, height: 844 } })

  await check('Escape dismisses only the chart menu and returns focus to the selected tile', async page => {
    await button(page, 'Play Tideglass').tap()
    await page.locator('[data-tide="voyage"]').tap()
    const beacon = page.locator('[data-beacon][tabindex="0"]')
    await beacon.focus()
    await page.keyboard.press('Enter')
    // Open without moving focus from the board, as with a keyboard shortcut.
    await button(page, 'Chart menu').evaluate(control => control.click())
    await page.getByRole('dialog', { name: 'Chart paused' }).waitFor()
    await page.keyboard.press('Escape')
    await nextFrame(page)
    assert.equal(await page.getByRole('dialog').count(), 0, 'Dismissing a chart dialog should not open Leave game')
    await expectFocus(beacon, 'The selected beacon must regain keyboard focus')
    assert.ok(await page.locator('[data-tide="undo"]').isEnabled())
  }, { viewport: { width: 390, height: 844 } })

  await check('Tideglass discards an interrupted touch without recording a move', async page => {
    await button(page, 'Play Tideglass').tap()
    await page.locator('[data-tide="voyage"]').tap()
    const beacon = page.locator('[data-beacon]').first()
    const box = await beacon.boundingBox()
    assert.ok(box)
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const cdp = await page.context().newCDPSession(page)
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await page.locator('[data-tide-board][data-drawing]').waitFor()
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      assert.equal(await page.locator('[data-tide-board][data-drawing]').count(), 0)
      assert.ok(await page.locator('[data-tide="undo"]').isDisabled())
      await beacon.tap()
      assert.ok(await page.locator('[data-tide="undo"]').isEnabled())
    } finally {
      await cdp.detach()
    }
  }, { viewport: { width: 390, height: 844 } })

  await check('Short landscape settings respect safe areas and scroll to every action', async page => {
    await page.locator('.mobile-player').evaluate(node => {
      node.style.setProperty('--safe-top', '18px')
      node.style.setProperty('--safe-right', '46px')
      node.style.setProperty('--safe-bottom', '22px')
      node.style.setProperty('--safe-left', '32px')
    })
    await button(page, 'Practice settings').tap()
    const modal = page.getByRole('dialog', { name: 'Practice settings' })
    assert.ok(await modal.evaluate(node => {
      const box = node.getBoundingClientRect()
      return box.top >= 18 && box.right <= innerWidth - 46 && box.bottom <= innerHeight - 22 && box.left >= 32
    }), 'Dialog must stay inside each safe inset')
    const sound = page.getByRole('switch', { name: 'Game sounds' })
    await sound.tap()
    assert.equal(await sound.getAttribute('aria-checked'), 'false')
    await button(page, 'Done').tap()
    assert.equal(await modal.count(), 0)
  }, { viewport: { width: 568, height: 240 } })

  await check('Reduced motion stops decorative star and control animations', async page => {
    const favorite = button(page, 'Favorite Stack Tower')
    await favorite.tap()
    assert.equal(await favorite.getAttribute('aria-pressed'), 'true')
    assert.equal(await favorite.locator('svg').evaluate(node => getComputedStyle(node).animationName), 'none')
    await button(page, 'Practice settings').tap()
    assert.equal(await button(page, 'Done').evaluate(node => getComputedStyle(node).transitionDuration), '0s')
  }, { reducedMotion: 'reduce' })

  await check('Sudoku result is visible and keyboard replay restores game focus', async page => {
    await button(page, 'Play Competitive Sudoku').tap()
    const cells = page.getByRole('gridcell')
    await cells.first().waitFor()
    const givens = await cells.evaluateAll(nodes => nodes.map(node =>
      node.dataset.kind === 'clue' ? Number(node.getAttribute('aria-label').slice(-1)) : 0))
    for (const [cell, digit] of sudokuMoves(givens)) {
      await cells.nth(cell).tap()
      await button(page, 'Enter ' + digit).tap()
    }
    const result = page.getByRole('heading', { name: 'Grid solved' })
    await expectFocus(result, 'A completed round should focus its result')
    assert.ok(await result.evaluate(node => {
      const box = node.getBoundingClientRect()
      const header = document.querySelector('.mobile-top').getBoundingClientRect()
      return box.top >= header.bottom && box.bottom <= innerHeight
    }), 'The sticky header must leave the result heading visible')
    await page.keyboard.press('Tab')
    await expectFocus(button(page, 'New puzzle'), 'Result actions should follow in keyboard order')
    await page.keyboard.press('Enter')
    await expectFocus(button(page, 'Back to games'), 'Replay should restore focus to the game header')
    await cells.first().waitFor()
    assert.equal(await page.locator('[data-kind="placed"]').count(), 0)
  }, { viewport: { width: 320, height: 355 } })

  console.log('Mobile accessibility:', passed, 'passed,', failed, 'failed')
  if (failed) process.exitCode = 1
} finally {
  await browser?.close()
  if (httpServer) await new Promise(done => httpServer.close(done))
  await server?.close()
  assert.equal(dirname(cacheDir), resolve(tmpdir()))
  await rm(cacheDir, { recursive: true, force: true })
}

