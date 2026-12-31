import { playLibrary } from './play-library.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'

const live = process.argv.includes('--staging')
let failOfflineAsset = !live
const types = {
  '.webmanifest': 'application/manifest+json', '.html': 'text/html', '.js': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain',
}
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost').pathname
  if (failOfflineAsset && url === '/covers/competitive-sudoku.webp') {
    res.writeHead(503)
    res.end()
    return
  }
  const file = url === '/mobile/play' ? '/mobile/play.html' : url
  const root = /^\/(covers|games)\//.test(file) ? '../client/public' : 'out/web'
  try {
    if (!/^\/(mobile|covers|games)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(file)) throw Error()
    const body = readFileSync(join(root, file))
    res.writeHead(200, { 'Content-Type': types[extname(file)] })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
const context = await chromium.launchPersistentContext('', {
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
})
let passed = 0
function check(name, result) {
  assert.ok(result, name)
  passed++
  console.log('PASS', name)
}
try {
  if (!live) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = live ? 'https://staging.derasarium.com' : 'http://127.0.0.1:' + server.address().port
  context.setDefaultTimeout(15000)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const launch = origin + '/mobile/play'
  await page.goto(launch)
  await page.locator('[data-mobile-library]').waitFor()
  check('private page and install manifest', await page.evaluate(() =>
    document.querySelector('meta[name=robots]')?.content.includes('noindex') &&
    document.querySelector('link[rel=manifest]')?.href.endsWith('/mobile/manifest.webmanifest')))
  if (!live) {
    await page.locator('[data-offline-state="failed"]').waitFor({ timeout: 45000 })
    const retry = page.locator('[data-retry-offline]')
    check('failed precache offers retry in the practice library',
      await retry.isVisible() && await page.locator('[data-game-id="competitive-sudoku"]').isVisible())
    failOfflineAsset = false
    await retry.tap()
  }
  await page.locator('[data-offline-state="ready"]').waitFor({ timeout: 45000 })
  check('complete install reports offline readiness', await page.locator('[data-retry-offline]').count() === 0)
  const cdp = await context.newCDPSession(page)
  const { installabilityErrors: installErrors } = await cdp.send('Page.getInstallabilityErrors')
  check('Chromium installability ' + JSON.stringify(installErrors), installErrors.length === 0)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 45000 })
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  check('limited worker scope', scope === origin + '/mobile/')
  if (live) {
    const me = page.waitForResponse(r => r.url() === 'https://api-staging.derasarium.com/api/auth/me')
    const doc = page.waitForResponse(r => r.request().isNavigationRequest() && new URL(r.url()).pathname === '/mobile/online')
    await page.locator('[data-open-online="account"]').tap()
    await page.locator('[data-online-login]').waitFor()
    const headers = (await doc).headers()
    check('online page has private headers', headers['cache-control']?.includes('no-store') && headers['x-robots-tag']?.includes('noindex'))
    check('guest checked against staging only', (await me).status() === 401 && page.url() === origin + '/mobile/online?tab=account')
    await page.locator('[data-online-signup]').tap()
    await page.locator('.player-auth a[href="/privacy"]').tap()
    await page.locator('dialog[open]').waitFor()
    check('signup opens privacy in the app', new URL(page.url()).pathname === '/mobile/online')
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    await page.evaluate(() => window.dispatchEvent(new Event('derasarium:back', { cancelable: true })))
    for (const tab of ['play', 'tournaments']) {
      await page.locator('[data-online-nav="' + tab + '"]').tap()
      check(tab + ' requires sign-in', page.url() === origin + '/mobile/online?tab=' + tab && await page.locator('[data-online-login]').isVisible())
    }
    await page.locator('.online-back').tap()
    await page.locator('[data-mobile-library]').waitFor()
    check('practice still opens', page.url() === launch)
    const deletion = await page.goto(origin + '/delete-account')
    await page.locator('[data-deletion-login]').waitFor()
    check('web deletion page is accessible without installing the app', deletion.ok() &&
      await page.locator('.deletion-details').isVisible() && !await page.locator('[data-deletion-form]').count())
    check('web deletion is private', deletion.headers()['x-robots-tag']?.includes('noindex') &&
      deletion.headers()['cache-control']?.includes('no-store'))
    await page.locator('[data-deletion-login]').tap()
    check('deletion requires sign-in', await page.locator('.player-auth input[name="username"]').isVisible())
    await page.goto(launch)
    await page.locator('[data-mobile-library]').waitFor()
  }
  const cached = await page.evaluate(async () => {
    const version = document.querySelector('meta[name=derasarium-offline-version]')?.content
    const key = 'derasarium-player-' + version
    if (!version || !await caches.has(key)) return []
    return (await (await caches.open(key)).keys()).map(request => request.url)
  })
  check('only public player assets', cached.includes(launch) && cached.some(url => url.includes('/scene-')) &&
    cached.every(url => (url.startsWith(origin + '/mobile/') && !url.includes('/mobile/online')) || (url.startsWith(origin + '/') && /^\/(covers\/[a-z0-9-]+\.webp|games\/(neon-snake|memory-heist)\/[a-z0-9-]+\.(webp|jpg))$/.test(new URL(url).pathname))))
  check('16 covers and 20 arcade art files available offline',
    cached.filter(url => url.startsWith(origin + '/covers/')).length === 16 &&
    cached.filter(url => url.startsWith(origin + '/games/')).length === 20)
  await page.close()
  await context.setOffline(true)
  const offline = await context.newPage()
  offline.on('pageerror', err => errors.push(err.message))
  const response = await offline.goto(launch)
  check('cold offline launch served from service worker', response.fromServiceWorker())
  await offline.locator('[data-offline-state="ready"]').waitFor()
  check('existing installation verifies offline readiness', await offline.locator('[data-retry-offline]').count() === 0)
  await offline.locator('[data-open-online="play"]:disabled').waitFor()
  check('online actions disabled offline', await offline.locator('[data-open-online]:disabled').count() === 3)
  await offline.goto(origin + '/mobile/online?tab=play')
  await offline.locator('[data-mobile-library]').waitFor()
  check('offline online-page reload returns to practice', offline.url() === launch)
  await offline.locator('[data-game-id="competitive-sudoku"]').tap()
  await offline.getByRole('gridcell').first().waitFor()
  check('Sudoku opens offline', await offline.getByRole('gridcell').count() === 36)
  await offline.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const resume = offline.getByRole('button', { name: 'Resume' })
  await resume.waitFor()
  await offline.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  check('standalone player pauses after backgrounding', await resume.isVisible())
  await resume.tap()
  await offline.locator('[data-mobile-back]').tap()
  await offline.getByRole('button', { name: 'Leave game' }).tap()
  await offline.locator('[data-game-id="stack-tower"]').tap()
  await offline.locator('[data-mobile-drop]:enabled').waitFor()
  check('lazy Tower scene works offline', await offline.locator('.mobile-tower canvas').count() > 0)
  await offline.locator('[data-mobile-back]').tap()
  await offline.getByRole('button', { name: 'Leave game' }).tap()
  await playLibrary(offline, check)
  check('no runtime errors ' + JSON.stringify(errors), errors.length === 0)
  console.log(live ? 'Staging' : 'Local', 'home screen:', passed, 'passed, 0 failed')
} finally {
  await context.close()
  if (server.listening) server.close()
}
