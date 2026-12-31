// Local integration only. Requires a disposable test server with console-only development email.
import { sudokuMoves } from '../../scripts/sudoku-test-solver.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const site = 'http://127.0.0.1:5173'
const api = 'http://127.0.0.1:4000'
const start = site + '/mobile/online?tab=account'
const db = new URL(process.env.TEST_DATABASE_URL ?? '')
assert.ok(db.hostname === '127.0.0.1' && db.pathname.endsWith('_test') && db.protocol === 'postgresql:')
assert.equal(process.env.DATABASE_URL === db.href && process.env.APP_ENV === 'test' && !process.env.RESEND_API_KEY, true)
assert.equal((await (await fetch(api + '/health', { redirect: 'error' })).json()).environment, 'test')
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const errors = []
let passed = 0
function check(label, value) {
  assert.ok(value, label)
  console.log('PASS', label)
  passed++
}
const shots = process.env.MOBILE_SCREENSHOT_DIR
async function capture(page, file) {
  if (shots) await page.screenshot({ path: join(shots, file + '.png') })
}
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const back = page => page.evaluate(() => !window.dispatchEvent(new Event('derasarium:back', { cancelable: true })))
const tab = (page, id) => page.locator('[data-online-nav="' + id + '"]').tap()
const submit = page => page.locator('.player-auth form button[type="submit"]').tap()
const roster = []
async function deletionFlow(page, password) {
  const path = '/api/account/deletion-request'
  const web = site + '/delete-account'
  const malformed = await page.request.post(api + path, { headers: { 'Content-Type': 'application/json' }, data: '{invalid' })
  check('invalid JSON is rejected without reflecting the submitted value',
    malformed.status() === 400 && !((await malformed.text()).includes('invalid')))
  await page.locator('.online-account-links a[href="/privacy"]').tap()
  await page.locator('.online-policy').waitFor()
  check('account privacy opens in the app', await back(page))
  const open = page.locator('[data-delete-account]')
  const form = page.locator('[data-deletion-form]')
  await open.tap()
  await form.waitFor()
  check('back cancels before requesting account deletion', await back(page))
  await form.waitFor({ state: 'detached' })
  await open.tap()
  await form.waitFor()
  const title = await page.locator('dialog[open] .competition-dialog-heading h2').boundingBox()
  check('account deletion fits a phone', await fits(page) && title.width > 115 && title.height < 85)
  const send = async secret => {
    await form.locator('[name="currentPassword"]').fill(secret)
    await form.locator('[name="confirm"]').check()
    await form.locator('button[type="submit"]').tap()
  }
  await send('wrong-' + randomUUID())
  await page.locator('.deletion-request [role="alert"]').waitFor()
  check('wrong password clears confirmation', !await form.locator('input[type="checkbox"]').isChecked() &&
    await form.locator('input[type="password"]').inputValue() === '')
  await capture(page, 'deletion')
  await send(password)
  const receipt = page.locator('[data-deletion-receipt] code')
  const id = await receipt.innerText()
  check('received a verified request reference', id.startsWith('account-deletion-'))
  await back(page)
  await page.goto(web)
  check('web and app show the same outstanding request', await receipt.innerText() === id &&
    await page.locator('[data-deletion-receipt]').getByText(/still active/).isVisible())
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async text => { window.copiedReference = text } },
  }))
  await page.getByRole('button', { name: 'Copy reference' }).tap()
  await page.getByText('Reference copied.').waitFor()
  check('copies only the receipt ID on explicit request', await page.evaluate(() => window.copiedReference) === id)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.getByRole('button', { name: 'Copy reference' }).tap()
  await page.getByText(/Select the reference above/).waitFor()
  check('manual copy fallback keeps reference visible', await receipt.innerText() === id && await fits(page))
  // Simulate restoring a frozen tab into a different signed-in session.
  const mismatch = route => route.fulfill({
    status: 409, json: { error: 'Account changed' },
    headers: { 'access-control-allow-origin': site, 'access-control-allow-credentials': 'true' },
  })
  await page.route(api + path + '**', mismatch)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await page.getByText(/Your session changed/).waitFor({ timeout: 3500 })
  check('restoring a stale tab hides the previous receipt', !await receipt.count() && !await form.count())
  await page.unroute(api + path + '**', mismatch)
  // Delay an owner-bound response until after backgrounding and switching sessions.
  const backgroundCycle = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  for (const method of ['GET', 'POST']) {
    let resume, started
    const paused = new Promise(resolve => { resume = resolve })
    const inflight = new Promise(resolve => { started = resolve })
    const headers = { 'access-control-allow-origin': site, 'access-control-allow-credentials': 'true' }
    let switched = false
    const intercept = async route => {
      const verb = route.request().method()
      if (verb === 'OPTIONS') return route.fallback()
      if (switched) return route.fulfill({ headers, status: 409, json: { error: 'Account changed' } })
      if (verb !== method) return route.fulfill({ headers, json: { request: null } })
      started(true)
      await paused
      await route.fulfill({ headers, json: { request: { id, createdAt: new Date().toISOString() } } })
    }
    const pattern = api + path + '**'
    await page.route(pattern, intercept)
    await page.goto(web)
    if (method === 'POST') {
      await form.locator('[name="currentPassword"]').fill('synthetic-draft')
      await form.locator('[name="confirm"]').check()
      await backgroundCycle()
      check('unsubmitted password manager draft survives backgrounding',
        await form.locator('[name="currentPassword"]').inputValue() === 'synthetic-draft' &&
        await form.locator('[name="confirm"]').isChecked())
      await form.locator('button[type="submit"]').tap()
    }
    assert.ok(await Promise.race([inflight, page.waitForTimeout(4500)]), 'delayed ' + method + ' started')
    await page.evaluate(() => {
      window.receiptShown = false
      new MutationObserver(() => {
        if (document.querySelector('[data-deletion-receipt]')) window.receiptShown = true
      }).observe(document.body, { childList: true, subtree: true })
    })
    switched = true
    await backgroundCycle()
    resume()
    await page.locator('[role="alert"], [data-deletion-receipt]').first().waitFor({ timeout: 4500 })
    check('late ' + method + ' receipt is discarded and owner checked again',
      await page.getByText(/Your session changed/).isVisible() &&
      !await receipt.count() && !await page.evaluate(() => window.receiptShown))
    await page.unroute(pattern, intercept)
  }
  await page.goto(start)
  await page.locator('[data-online-logout]').waitFor()
}

async function register(width) {
  const context = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  roster.push(page)
  page.setDefaultTimeout(14000)
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if ([site, api].includes(url.origin)) return route.continue()
    return route.abort()
  })
  const username = 'app' + randomUUID().slice(0, 8)
  const password = 'Qa!7' + randomUUID()
  await page.addInitScript(() => { localStorage.setItem('derasarium_auth_user', JSON.stringify({ username: 'Stale' })) })
  await page.goto(start, { timeout: 60000 })
  await page.locator('[data-online-signup]').waitFor()
  check('private signed-out screen ignores cached profile', !(await page.locator('body').innerText()).includes('Stale') &&
    (await page.locator('meta[name="robots"]').getAttribute('content')).includes('noindex'))
  await capture(page, 'welcome')
  await page.locator('[data-online-signup]').tap()
  const form = page.locator('.player-auth')
  await form.locator('input[name="username"]').fill(username)
  await form.locator('input[name="email"]').fill(username + '@example.com')
  await form.locator('input[name="password"]').fill(password)
  await form.locator('input[name="confirmPassword"]').fill(password)
  await form.locator('a[href="/terms"]').tap()
  await page.locator('dialog[open]').waitFor()
  check('terms stay inside the player', page.url() === start && await back(page))
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  check('signup retained after terms', await form.locator('input[name="username"]').inputValue() === username && await fits(page))
  await form.locator('[type="checkbox"]').check()
  await submit(page)
  const code = await form.locator('.ac-auth-dev-hint__code').innerText()
  await form.locator('input[name="otp"]').fill(code)
  await submit(page)
  await page.locator('[data-online-logout]').waitFor()
  check('verified signup and starting coins', await page.locator('h1').innerText() === username &&
    (await page.locator('.online-coins').innerText()).includes('1,000'))
  await page.reload()
  await page.locator('[data-online-logout]').waitFor()
  check('cookie restores identity without cached profile', await page.locator('h1').innerText() === username &&
    await page.evaluate(() => !localStorage.getItem('derasarium_auth_user')))
  await capture(page, 'account')
  if (width === 390) {
    await page.route(api + '/api/auth/logout', route => route.abort(), { times: 1 })
    await page.locator('[data-online-logout]').tap()
    await page.getByText(/Sign-out wasn’t confirmed/).waitFor()
    check('failed logout reported', await page.locator('[data-online-logout]').isVisible())
    await page.locator('[data-online-logout]').tap()
    await page.locator('[data-online-login]').waitFor()
    check('logout confirmed by server', (await page.request.get(api + '/api/auth/me')).status() === 401)
    await page.locator('[data-online-login]').tap()
    await form.locator('input[name="username"]').fill(username)
    await form.locator('input[name="password"]').fill(password)
    await submit(page)
    await page.locator('[data-online-logout]').waitFor()
    check('returning sign-in', await page.locator('h1').innerText() === username)
  }
  if (width === 390) await deletionFlow(page, password)
  await tab(page, 'play')
  await page.locator('[data-duel-game="connect-4"]').waitFor()
  check('all free duel games fit', await page.locator('[data-duel-game]').count() === 14 && await fits(page))
  await capture(page, 'duels')
  return {
    page,
    signInOn: async other => {
      await other.locator('[data-online-login]').tap()
      const login = other.locator('.player-auth form')
      await login.locator('input[name="username"]').fill(username)
      await login.locator('input[name="password"]').fill(password)
      await submit(other)
      await other.locator('[data-online-logout]').waitFor()
      assert.equal(await other.locator('h1').innerText(), username)
    },
  }
}
async function checkAccountSwitch(stale, signInOn) {
  await stale.goto(start)
  await stale.locator('[data-delete-account]').waitFor()
  const displayed = await stale.locator('h1').innerText()
  const second = await stale.context().newPage()
  try {
    await second.route('**/*', route => [site, api].includes(new URL(route.request().url()).origin)
      ? route.continue() : route.abort())
    await second.goto(start)
    await second.locator('[data-online-logout]').tap()
    await signInOn(second)
    assert.notEqual(await second.locator('h1').innerText(), displayed)
    const response = stale.waitForResponse(r => r.request().method() === 'GET' &&
      new URL(r.url()).pathname === '/api/account/deletion-request')
    await stale.locator('[data-delete-account]').tap()
    check('another tab changed the account', (await response).status() === 409)
    await stale.getByText(/Your session changed/).waitFor()
    check('stale tab cannot see a receipt or submit a request',
      !await stale.locator('[data-deletion-receipt], [data-deletion-form]').count())
  } finally {
    await second.close()
  }
}
async function openGame(page) {
  await page.locator('[data-duel-game="connect-4"]').tap()
  await page.locator('[data-duel-queue]').tap()
}
async function match(pages) {
  for (const p of pages) await p.locator('.connect-table').first().waitFor({ timeout: 23000 })
  check('paired server board fits both phones', (await Promise.all(pages.map(fits))).every(Boolean))
  await capture(pages[0], 'board')
  for (let move = 0; move < 7; move++) {
    const turn = await Promise.any(pages.map(async p => {
      const column = p.locator('.connect-table__column[aria-disabled="false"][data-column="' + move % 2 + '"]')
      await column.waitFor()
      return column
    }))
    await turn.tap()
    for (const p of pages) await p.waitForFunction(n =>
      document.querySelectorAll('.connect-table__piece[data-ghost="false"] .connect-table__disc').length >= n ||
      document.querySelector('.connect-table__result') || !document.querySelector('.connect-table'), move + 1)
  }
  check('seven live moves shared', true)
}
async function cups(page) {
  await tab(page, 'tournaments')
  const select = page.locator('select[aria-label="Tournament game"]')
  await page.locator('.competition-primary').first().waitFor()
  check('14 games with 4 coin brackets each', await page.locator('.competition-game-group').count() === 14 &&
    await page.locator('.competition-primary').count() === 56)
  await select.selectOption('connect-4')
  check('game filter and narrow layout', await page.locator('.competition-primary').count() === 4 && await fits(page))
  await capture(page, 'brackets')
}
async function enter(page, index) {
  await page.locator('.competition-primary').nth(index).tap()
  const confirm = page.getByTestId('confirm-competition-join-btn')
  await confirm.waitFor()
  check('entry requires coin confirmation', /coin/i.test(await confirm.innerText()) && !await page.locator('.competition-card-waiting').count())
  await page.locator('dialog[open] a[href="/terms"]').tap()
  await page.locator('.online-policy').waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 2)
  await back(page)
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 1)
  check('Back closes terms and preserves pending entry', await confirm.isVisible() &&
    await page.locator('.online-policy').count() === 0)
  await confirm.tap()
}
try {
  const { page: a, signInOn } = await register(390)
  const { page: b } = await register(360)
  await openGame(a)
  await a.getByTestId('queue-elapsed-clock').filter({ hasText: /00:0[1-9]/ }).waitFor()
  check('queue owns Android Back', await back(a))
  await a.locator('[data-duel-create]').tap()
  const link = await a.getByLabel('Invite link').inputValue()
  await b.locator('#mobile-duel-code').fill(link)
  await b.locator('[data-duel-check]').tap()
  await b.locator('[data-duel-join]').waitFor()
  check('friend code requires confirmation', link.startsWith(site + '/invite/') &&
    await b.locator('[data-duel-join]').innerText() === 'Join free match')
  await back(b)
  await back(a)
  await openGame(a)
  await openGame(b)
  await a.locator('.connect-table').first().waitFor({ timeout: 23000 })
  check('match owns Android Back', await back(a))
  await a.locator('.mobile-duel__dialog[open]').waitFor()
  await back(a)
  const saved = () => a.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('derasarium_mobile_duel:'))
    return key && localStorage.getItem(key)
  })
  const id = await saved()
  a.once('dialog', dialog => dialog.accept())
  await a.reload()
  await a.locator('.connect-table').first().waitFor()
  check('participant restored same active duel', !!id && id === await saved())
  const profileReads = [0, 0]
  const me = api + '/api/auth/me'
  for (const [i, page] of roster.entries()) {
    await page.route(me, route => {
      profileReads[i]++
      return profileReads[i] > 2 ? route.abort() : route.continue()
    })
  }
  await match(roster)
  for (const page of roster) {
    await page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('derasarium_mobile_duel:')))
  }
  // Keep both result views mounted through the profile response and subsequent renders.
  await a.waitForTimeout(2000)
  check('one profile read per completed duel for each player (' + profileReads.join(', ') + ')',
    profileReads.every(reads => reads === 1))
  for (const page of roster) {
    await page.unroute(me)
    await page.reload()
    await page.locator('[data-duel-game="connect-4"]').waitFor()
    await cups(page)
  }
  await enter(a, 1)
  const leave = a.getByRole('button', { name: 'Leave Competition' })
  await leave.waitFor()
  check('tournament owns Back', await back(a) && !await a.locator('[data-online-nav]').count())
  await a.reload()
  await leave.waitFor()
  check('restores joined bracket after reload', await a.locator('.competition-tier-card').count() === 1)
  await leave.tap()
  await a.locator('select[aria-label="Tournament game"]').waitFor()
  await a.locator('.competition-primary').first().waitFor()
  for (const page of roster) await page.locator('select[aria-label="Tournament game"]').selectOption('competitive-sudoku')
  await enter(a, 0)
  await enter(b, 0)
  const grid = async page => {
    const cells = page.getByRole('gridcell')
    await cells.first().waitFor({ timeout: 30000 })
    return cells.evaluateAll(list => list.map(el =>
      el.dataset.kind === 'clue' ? Number(el.getAttribute('aria-label').slice(-1)) : 0))
  }
  const [left, right] = await Promise.all(roster.map(grid))
  check('two players receive identical Sudoku grids', left.length === 36 && left.join() === right.join())
  await capture(a, 'tournament')
  const moves = sudokuMoves(left)
  for (const [cell, digit] of moves) {
    await a.getByRole('gridcell').nth(cell).tap()
    await a.getByRole('button', { name: 'Enter ' + digit, exact: true }).tap()
    if (cell !== moves.at(-1)[0]) await a.waitForFunction(i =>
      document.querySelectorAll('[role="gridcell"]')[i]?.dataset.kind === 'placed', cell)
  }
  for (const page of roster) await page.locator('.competition-play__result-cta').waitFor({ timeout: 24000 })
  await a.locator('.competition-result.is-win').waitFor()
  await b.locator('.competition-result.is-loss').waitFor()
  check('both tournament results confirmed', await fits(a) && await fits(b))
  await capture(a, 'result')
  const balances = await Promise.all(roster.map(async page =>
    (await (await page.request.get(api + '/api/auth/me')).json()).user.balances.coins))
  check('server awarded winner and refunded cancelled entry', balances[0] === 1001 && balances[1] === 999)
  await checkAccountSwitch(b, signInOn)
  check('no uncaught page errors', errors.length === 0)
  console.log('Mobile online:', passed, 'passed, 0 failed')
} catch (error) {
  for (const [i, page] of roster.entries()) {
    await capture(page, 'failure' + i)
    console.error('Screen', i, (await page.locator('body').innerText()).replace(/\d{6}/g, '******').slice(0, 300))
  }
  console.error('Page errors', errors.slice(0, 2))
  throw error
} finally {
  await browser.close()
}
