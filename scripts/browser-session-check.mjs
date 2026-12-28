// Run from the repository root with node scripts/browser-session-check.mjs.
// Vite renders the real providers and controls. All HTTP replies are local fixtures.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { resolve } from 'node:path'

const component = `
import { createRoot } from 'react-dom/client'
import { AuthProvider, useAuth } from './auth/AuthContext'
import Navbar from './components/Navbar'
import Console from './admin/AdminConsolePage'
import App from './App'
import { createMatchStorage } from './lib/matchStorage'
import { apiFetch } from './lib/api'
window.requestFixture = apiFetch
window.makeStorage = createMatchStorage
import './i18n'
import './styles/tokens.css'
import './index.css'
function Player() {
  const state = useAuth()
  window.auth = state
  return <><output>{state.loading ? 'loading' : state.user?.username || 'guest'}</output>
    <Navbar onNavigateHome={()=>{}} onNavigateProfile={()=>{}} /></>
}
createRoot(document.getElementById('root')).render(location.pathname.startsWith('/admin')
  ? <Console /> : location.pathname === '/wallet' || location.search ? <App /> : <AuthProvider><Player /></AuthProvider>)
`
const root = resolve('packages/client')
const server = await createServer({
  root, envDir: false, cacheDir: resolve('Temp/session-browser-cache'),
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify('http://127.0.0.1:4000') },
  server: { host: '127.0.0.1', port: 5196, strictPort: true, hmr: false },
  plugins: [{
    name: 'isolated-session-test',
    enforce: 'pre',
    transform(_, id) { if (id.endsWith('/src/main.tsx')) return component },
  }],
})
let browser
let passed = 0
let failed = 0
const check = (name, condition) => {
  if (condition) passed++
  else failed++
  console.log(condition ? 'PASS' : 'FAIL', name)
}
const user = (username) => ({ username, id: username, balances: { coins: 123 }, gamesPlayed: 0, gamesWon: 0 })
const account = 'derasarium_auth_user'
const errors = []
try {
  await server.listen()
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 } })
  const origin = server.resolvedUrls.local[0]
  const page = await ctx.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  let failLogout = true
  let current = 'First'
  let hold
  function deferSession() {
    let requested, release
    const waiting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Missing session request')), 12000)
      requested = () => { clearTimeout(timer); resolve() }
    })
    const gate = new Promise(r => { release = r })
    hold = async () => { requested(); await gate }
    return { waiting, release }
  }
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === new URL(origin).origin) return route.continue()
    if (url.origin !== 'http://127.0.0.1:4000') return route.abort()
    const headers = { 'Access-Control-Allow-Origin': new URL(origin).origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (url.pathname === '/api/wallet/history') return route.fulfill({ headers, json: { history: [] } })
    if (url.pathname === '/api/auth/social/providers') return route.fulfill({ headers, json: { providers: [] } })
    if (url.pathname.endsWith('/me')) {
      const who = current
      const next = hold
      hold = undefined
      if (next) await next()
      if (url.pathname === '/api/auth/me' && !who) return route.fulfill({ headers, status: 401, json: { error: 'Guest' } })
      const data = url.pathname.includes('/admin/') ? { environment: 'test', permissions: [], user: { ...user(who), role: 'OWNER' } } : { user: user(who) }
      return route.fulfill({ headers, json: data })
    }
    if (url.pathname === '/api/admin/login') return route.fulfill({ headers, json: { success: true } })
    if (url.pathname === '/api/admin/expired') return route.fulfill({ headers, status: 401, json: { code: 'ADMIN_SESSION_INVALID' } })
    if (url.pathname === '/api/auth/logout') {
      if (failLogout) return route.fulfill({ status: 503, headers, json: { error: 'Unavailable' } })
      return route.fulfill({ status: 204, headers })
    }
    if (url.pathname === '/api/auth/login') return route.fulfill({ headers, json: { user: user('Second') } })
    return route.fulfill({ headers, json: { staffUnreadThreadsCount: 0 } })
  })
  await page.addInitScript(({ key, stale }) => localStorage.setItem(key, JSON.stringify(stale)), { key: account, stale: user('Former') })
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const output = () => page.locator('output').textContent()
  const clickLogout = async () => {
    const trigger = page.locator('#ac-account-trigger')
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
    const completed = page.waitForResponse(r => r.url().endsWith('/api/auth/logout'))
    await page.getByRole('menuitem', { name: 'Log out' }).click()
    await completed
    await settle()
  }
  const opening = deferSession()
  await page.goto(origin)
  await opening.waiting
  check('a browser cache cannot present a previous account before verification', !await page.locator('#ac-account-trigger').count())
  check('restricted storage still supports match navigation in this tab', await page.evaluate(() => {
    const storage = window.makeStorage(() => { throw new DOMException('Unavailable', 'SecurityError') })
    storage.setItem('match', 'one')
    if (storage.getItem('match') !== 'one') return false
    storage.removeItem('match')
    return storage.getItem('match') === null
  }))
  check('failed storage writes and removals cannot revive an earlier room', await page.evaluate(() => {
    const unavailable = () => { throw new DOMException('Unavailable', 'QuotaExceededError') }
    const storage = window.makeStorage(() => ({ getItem: () => 'old', setItem: unavailable, removeItem: unavailable }))
    storage.setItem('room', 'current')
    if (storage.getItem('room') !== 'current') return false
    storage.removeItem('room')
    return storage.getItem('room') === null
  }))
  opening.release()
  await page.waitForFunction(() => window.auth?.user?.username === 'First' && !window.auth.loading)
  check('profile and balance are not persisted to disk', await page.evaluate(key => !localStorage.getItem(key), account))
  await clickLogout()
  check('temporary logout failure keeps current session visible', await output() === 'First')
  check('unconfirmed sign-out displays a retryable alert', await page.getByRole('alert').isVisible())
  if (await output() !== 'First') await page.evaluate(() => window.auth.refreshUser())
  await settle()
  failLogout = false
  const pending = deferSession()
  await page.evaluate(() => { window.pending = window.auth.refreshUser() })
  await pending.waiting
  await clickLogout()
  check('confirmed logout shows a guest', await output() === 'guest')
  pending.release()
  await page.evaluate(() => window.pending)
  await settle()
  check('a delayed refresh cannot undo logout', await output() === 'guest')
  const stale = deferSession()
  await page.evaluate(() => { window.pending = window.auth.refreshUser() })
  await stale.waiting
  await page.evaluate(() => window.auth.logIn('Second', 'fixture'))
  stale.release()
  await page.evaluate(() => window.pending)
  await settle()
  check('a newer sign-in wins over the previous profile read', await output() === 'Second')
  const otherTab = await ctx.newPage()
  await otherTab.goto(origin)
  await otherTab.waitForFunction(() => window.auth?.user?.username === 'First' && !window.auth.loading)
  current = 'Third'
  await otherTab.evaluate(() => window.auth.logIn('Third', 'fixture'))
  await page.waitForFunction(() => window.auth?.user?.username === 'Third')
  check('a change from a second tab rechecks the server session', await output() === 'Third')
  check('the notification contains no profile details', await page.evaluate(() => {
    const signal = localStorage.getItem('derasarium_session_changed')
    return Boolean(signal && !signal.includes('Third') && !localStorage.getItem('derasarium_auth_user'))
  }))
  await otherTab.close()
  const signedOutRead = deferSession()
  current = ''
  await page.evaluate(() => { window.pending = window.auth.refreshUser() })
  await signedOutRead.waiting
  await page.evaluate(() => window.auth.logIn('Second', 'fixture'))
  signedOutRead.release()
  await page.evaluate(() => window.pending)
  await settle()
  check('a delayed 401 from before sign-in cannot remove the active player', await output() === 'Second')
  current = 'StaffA'
  const delayedStaff = deferSession()
  await page.goto(origin + 'admin/unknown')
  await delayedStaff.waiting
  await page.evaluate(() => window.dispatchEvent(new Event('admin-session-expired')))
  const reply = page.waitForResponse(r => r.url().endsWith('/api/admin/me'))
  delayedStaff.release()
  await reply
  await settle()
  check('expired staff access stays closed after a late session reply', !await page.locator('.admin-shell').count() && await page.locator('input[type=password]').isVisible())
  // Two staff requests expire out of order across a successful new sign-in.
  await page.reload()
  await page.locator('.admin-shell').waitFor()
  const lateUrl = 'http://127.0.0.1:4000/api/admin/late'
  let releaseOld
  const gate = new Promise(resolve => { releaseOld = resolve })
  await page.route(lateUrl, async route => {
    await gate
    await route.fulfill({ status: 401, json: { code: 'ADMIN_SESSION_INVALID' },
      headers: { 'Access-Control-Allow-Origin': new URL(origin).origin, 'Access-Control-Allow-Credentials': 'true' } })
  })
  const firstRequest = page.waitForRequest(lateUrl)
  await page.evaluate(() => { window.oldStaff = window.requestFixture('/api/admin/late').catch(e => e.status) })
  await firstRequest
  await page.evaluate(() => window.requestFixture('/api/admin/expired').catch(e => e.status))
  await page.locator('.command-access input[name=username]').fill('StaffB')
  await page.locator('.command-access input[name=password]').fill('Fixture-Password')
  current = 'StaffB'
  const staffB = deferSession()
  await page.locator('.command-access button[type=submit]').click()
  await staffB.waiting
  releaseOld()
  const lateStatus = await page.evaluate(() => window.oldStaff)
  const verified = page.waitForResponse(r => r.url().endsWith('/api/admin/me'))
  staffB.release()
  await verified
  await settle()
  check('a previous staff 401 cannot cancel the next verified sign-in', lateStatus === 401 &&
    (await page.locator('.cc-identity').allTextContents()).join('').includes('StaffB'))
  current = ''
  await page.goto(origin + 'wallet')
  await page.locator('.player-auth input[name=username]').fill('Second')
  await page.locator('.player-auth input[name=password]').fill('Fixture-Login')
  await page.locator('.player-auth button[type=submit]').click()
  await page.locator('#ac-account-trigger').waitFor()
  await settle()
  check('signing in to a protected link retains the requested page',
    new URL(page.url()).pathname === '/wallet' && await page.locator('#wallet-coins-heading').count() === 1)
  await page.goto(origin + 'wallet')
  await page.locator('.player-auth input[name=username]').waitFor()
  await page.keyboard.press('Escape')
  await settle()
  check('cancelling a protected link returns to the library', new URL(page.url()).pathname === '/')
  await page.addInitScript(() => Object.defineProperty(window, 'sessionStorage', {
    get() { throw new DOMException('Storage denied', 'SecurityError') },
  }))
  await page.goto(origin + '?restricted')
  await page.locator('#arcade-title, .ac-error-card').first().waitFor()
  check('the home library renders even with browser storage blocked', await page.locator('#arcade-title').isVisible())
  check('no page errors or unhandled rejections', errors.length === 0)
  console.log({ passed, failed })
  if (failed) process.exitCode = 1
} finally {
  await browser?.close()
  await server.close()
}
