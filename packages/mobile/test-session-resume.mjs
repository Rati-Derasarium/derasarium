import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as http } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const cacheDir = await mkdtemp(join(tmpdir(), 'derasarium-mobile-session-'))
const root = fileURLToPath(new URL('.', import.meta.url))
const server = http()
let vite
let browser
let passed = 0
let failed = 0

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const views = ['/delete-account', '/mobile/online']
  const entry = '/audit-session-entry.tsx'
  vite = await createServer({
    root, cacheDir, configFile: false, envDir: false, publicDir: false,
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify(origin) },
    optimizeDeps: { include: ['socket.io-client', 'i18next', 'react-i18next'] },
    server: { middlewareMode: true, ws: { server }, watch: null },
    plugins: [react(), {
      name: 'local-session-fixture',
      resolveId(id) { if (id === entry) return resolve(root, entry.slice(1)).replaceAll('\\', '/') },
      load(id) {
        if (!id.endsWith(entry)) return
        return `import React from 'react'
          import { createRoot } from 'react-dom/client'
          import '../client/src/i18n'
          import Deletion from '../client/src/mobile-online/DeleteAccountPage'
          import Online from '../client/src/mobile-online/index'
          createRoot(document.getElementById('root')).render(
            location.pathname === '/delete-account' ? <Deletion /> : <Online />)`
      },
    }],
  })
  server.on('request', (req, res) => {
    const path = new URL(req.url, origin).pathname
    if (!views.includes(path)) return vite.middlewares(req, res)
    void vite.transformIndexHtml(path, `<!doctype html><html lang="en"><head><title>Mobile session fixture</title></head>
      <body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`).then(html => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
      res.end(html)
    }, () => res.writeHead(500).end())
  })
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })

  const person = (id, username) => ({
    id, username, isEmailVerified: true, balances: { coins: 100 }, gamesPlayed: 0, gamesWon: 0,
  })
  const first = person('fixture-a', 'Fixture Alice')
  const second = person('fixture-b', 'Fixture Bob')
  const reference = 'fixture-receipt-a'
  const receipt = { id: reference, createdAt: '2026-12-01T00:00:00Z' }

  async function check(label, path, run, requestExists = false) {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    let actor = first
    let authReads = 0
    let receiptExists = requestExists
    let heldSession
    let inviteReads = 0
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await context.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin === origin && url.pathname === '/api/competitions/templates') {
        return route.fulfill({ json: { templates: [], rooms: [], playerMode: 'coins', joiningAvailable: true } })
      }
      if (url.origin === origin && url.pathname === '/socket.io/') return route.fulfill({ status: 503, body: '' })
      if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
      if (url.origin === origin && url.pathname === '/api/auth/me') {
        authReads++
        if (heldSession && !heldSession.started) {
          heldSession.started = true
          const result = await heldSession.response
          if (typeof result === 'number') return route.fulfill({ status: result, json: { error: 'Session check failed' } })
          if (result) return route.fulfill({ json: result })
        }
        return actor ? route.fulfill({ json: { user: actor } }) : route.fulfill({ status: 401, json: { error: 'Guest' } })
      }
      if (url.origin === origin && url.pathname.startsWith('/api/matches/guest-link/')) {
        inviteReads++
        return route.fulfill({ json: { valid: false } })
      }
      if (url.origin === origin && url.pathname === '/api/account/deletion-request') {
        const request = route.request()
        const submission = request.method() === 'POST' ? request.postDataJSON() : null
        const expected = submission?.expectedUserId ?? url.searchParams.get('expectedUserId')
        if (!actor || expected !== actor.id) return route.fulfill({ status: 409, json: { error: 'Account changed' } })
        if (submission) {
          if (submission.currentPassword !== 'synthetic-password' || submission.confirm !== true) {
            return route.fulfill({ status: 400, json: { error: 'Incorrect confirmation' } })
          }
          assert.equal(actor, first)
          receiptExists = true
        }
        return route.fulfill({ json: { request: actor === first && receiptExists ? receipt : null } })
      }
      errors.push('Unexpected request to ' + url.origin + url.pathname)
      return route.abort()
    })
    try {
      await page.goto(origin + path)
      if (path === '/mobile/online?tab=play') await page.locator('[data-duel-check]').waitFor()
      else if (path === '/mobile/online?tab=tournaments') await page.getByLabel('Tournament game').waitFor()
      else await page.getByText(first.username, { exact: true }).first().waitFor()
      await run(page, {
        switchAccount: (next = second) => { actor = next }, authReads: () => authReads, inviteReads: () => inviteReads,
        holdSession: () => {
          const response = Promise.withResolvers()
          heldSession = { response: response.promise, release: response.resolve }
          return {
            started: page.waitForRequest(req => new URL(req.url()).pathname === '/api/auth/me'),
            release: response.resolve,
          }
        },
      })
      assert.deepEqual(errors, [])
      assert.deepEqual(await page.evaluate(() => [Object.entries(localStorage), Object.entries(sessionStorage)]), [[], []])
      passed++
      console.log('PASS', label)
    } catch (error) {
      failed++
      console.error('FAIL', label, error.message, ...errors)
    } finally {
      heldSession?.release()
      await context.close()
    }
  }

  const restore = page => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  const focus = page => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const connection = (page, connected) => page.evaluate(value => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value })
    window.dispatchEvent(new Event(value ? 'online' : 'offline'))
  }, connected)
  const foreground = page => page.evaluate(() => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value: true }, visibilityState: { configurable: true, value: 'hidden' },
    })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const form = page => page.locator('[data-deletion-form]')
  const password = page => form(page).locator('[name="currentPassword"]')

  await check('Deletion discards the previous account draft on foregrounding', '/delete-account', async (page, fixture) => {
    await password(page).fill('synthetic-draft')
    fixture.switchAccount()
    await foreground(page)
    await page.getByText(second.username, { exact: true }).first().waitFor()
    assert.equal(await password(page).inputValue(), '')
    assert.equal(await page.getByText(first.username, { exact: true }).count(), 0)
  })

  await check('Deletion preserves the same-account password manager draft', '/delete-account', async (page, fixture) => {
    await password(page).fill('synthetic-draft')
    const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/auth/me')
    await foreground(page)
    await response
    assert.equal(fixture.authReads(), 2)
    assert.equal(await password(page).inputValue(), 'synthetic-draft')
  })

  await check('Restored deletion page hides a signed-out account and its receipt', '/delete-account', async (page, fixture) => {
    await page.getByText(reference).waitFor()
    fixture.switchAccount(null)
    await restore(page)
    await page.getByRole('button', { name: 'Sign in to continue' }).waitFor()
    assert.equal(await page.getByText(reference).count(), 0)
  }, true)

  await check('Restored online Account checks the current identity and clears the prior dialog', '/mobile/online?tab=account', async (page, fixture) => {
    await page.getByRole('button', { name: 'Delete account' }).click()
    await page.getByText(reference).waitFor()
    fixture.switchAccount()
    await restore(page)
    await page.getByRole('heading', { name: second.username }).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(await page.getByText(reference).count(), 0)
  }, true)

  await check('Focusing a still-visible online window checks the current identity', '/mobile/online?tab=account', async (page, fixture) => {
    fixture.switchAccount()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.getByRole('heading', { name: second.username }).waitFor()
    assert.equal(await page.getByText(first.username, { exact: true }).count(), 0)
  })

  await check('The verified receipt appears in both deletion routes after a confirmed request', '/mobile/online?tab=account', async page => {
    await page.getByRole('button', { name: 'Delete account' }).click()
    const submit = async value => {
      await password(page).fill(value)
      await form(page).locator('[name="confirm"]').check()
      await form(page).getByRole('button', { name: 'Request account deletion' }).click()
    }
    await submit('incorrect-fixture-password')
    await page.getByText(/Check your current password/).waitFor()
    assert.equal(await password(page).inputValue(), '')
    assert.equal(await form(page).locator('[name="confirm"]').isChecked(), false)
    await submit('synthetic-password')
    await page.getByText(reference).waitFor()
    await page.goto(origin + '/delete-account')
    await page.getByText(reference).waitFor()
    assert.equal(await form(page).count(), 0)
  })

  await check('A held standalone session check conceals the previous account and receipt', '/delete-account', async (page, fixture) => {
    await page.getByText(reference).waitFor()
    fixture.switchAccount()
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    await focus(page)
    assert.equal(await page.getByText(first.username, { exact: true }).first().isVisible(), false)
    assert.equal(await page.getByText(reference).isVisible(), false)
    assert.equal(await page.getByRole('button', { name: 'Copy reference' }).count(), 0)
    held.release()
    await page.getByText(second.username, { exact: true }).first().waitFor()
    assert.equal(await page.getByText(reference).count(), 0)
    assert.equal(fixture.authReads(), 2)
  }, true)

  await check('A held online Account check closes the dialog and drops a switched account’s draft', '/mobile/online?tab=account', async (page, fixture) => {
    await page.getByRole('button', { name: 'Delete account' }).click()
    await password(page).fill('synthetic-draft')
    fixture.switchAccount()
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    assert.equal(await page.getByText(first.username, { exact: true }).first().isVisible(), false)
    assert.equal(await password(page).isVisible(), false)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    held.release()
    await page.getByRole('heading', { name: second.username }).waitFor()
    await page.getByRole('button', { name: 'Delete account' }).click()
    assert.equal(await password(page).inputValue(), '')
  })

  await check('An idle Play check gates duel entry until a session is confirmed', '/mobile/online?tab=play', async (page, fixture) => {
    await page.getByLabel('Friend code or invite link').fill('abcdef123456')
    const start = page.locator('[data-duel-check]')
    const box = await start.boundingBox()
    assert.ok(box)
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    assert.equal(await start.isVisible(), false)
    assert.equal(fixture.inviteReads(), 0)
    held.release(401)
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
    assert.equal(await page.locator('[data-playing="true"]').count(), 0)
  })

  await check('A failed mobile session check preserves the hidden same-account draft through retry', '/mobile/online?tab=account', async (page, fixture) => {
    await page.getByRole('button', { name: 'Delete account' }).click()
    await password(page).fill('synthetic-draft')
    await form(page).locator('[name="confirm"]').check()
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    held.release(503)
    await page.getByRole('heading', { name: 'Can’t reach Derasarium' }).waitFor()
    assert.equal(await password(page).isVisible(), false)
    await page.getByRole('button', { name: 'Try again' }).click()
    await password(page).waitFor()
    assert.equal(await password(page).inputValue(), 'synthetic-draft')
    assert.equal(await form(page).locator('[name="confirm"]').isChecked(), true)
    assert.equal(fixture.authReads(), 3)
  })

  await check('A restored standalone draft survives a transient error for the same account', '/delete-account', async (page, fixture) => {
    await password(page).fill('synthetic-draft')
    const held = fixture.holdSession()
    await restore(page)
    await held.started
    assert.equal(await password(page).isVisible(), false)
    held.release(503)
    await page.getByRole('alert').waitFor()
    await page.getByRole('button', { name: 'Try again' }).click()
    await password(page).waitFor()
    assert.equal(await password(page).inputValue(), 'synthetic-draft')
  })

  await check('Standalone deletion stays concealed offline and while reconnecting', '/delete-account', async (page, fixture) => {
    await page.getByText(reference).waitFor()
    fixture.switchAccount()
    await connection(page, false)
    await page.getByText('You’re offline. Reconnect to check your session.').waitFor()
    await focus(page)
    assert.equal(await page.getByText(reference).isVisible(), false)
    assert.equal(fixture.authReads(), 1)
    const held = fixture.holdSession()
    await connection(page, true)
    await held.started
    assert.equal(await page.getByText(reference).isVisible(), false)
    held.release()
    await page.getByText(second.username, { exact: true }).first().waitFor()
    assert.equal(await page.getByText(reference).count(), 0)
  }, true)

  await check('A pending pre-disconnect response cannot expose the old account after reconnect', '/delete-account', async (page, fixture) => {
    await page.getByText(reference).waitFor()
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    await connection(page, false)
    fixture.switchAccount()
    await connection(page, true)
    await page.evaluate(() => {
      window.oldAccountShown = false
      const receipt = document.querySelector('[data-deletion-receipt]')
      new MutationObserver(() => {
        if (receipt.getClientRects().length) window.oldAccountShown = true
      }).observe(document.body, { subtree: true, childList: true, attributes: true })
    })
    held.release({ user: first })
    await page.getByText(second.username, { exact: true }).first().waitFor()
    assert.equal(await page.evaluate(() => window.oldAccountShown), false)
    assert.equal(fixture.authReads(), 3)
  }, true)

  await check('Switching to Play checks the session before offering duel actions', '/mobile/online?tab=account', async (page, fixture) => {
    const held = fixture.holdSession()
    await page.getByRole('button', { name: 'Duels' }).click()
    await held.started
    assert.equal(await page.getByRole('heading', { name: first.username }).count(), 0)
    assert.equal(await page.locator('[data-duel-check]').count(), 0)
    held.release()
    await page.locator('[data-duel-check]').waitFor()
    assert.equal(fixture.authReads(), 2)
  })

  await check('Focus and restoration leave an active duel entry alone', '/mobile/online?tab=play', async (page, fixture) => {
    const inviteResponse = Promise.withResolvers()
    await page.route('**/api/matches/guest-link/**', async route => {
      await inviteResponse.promise
      await route.fallback()
    })
    try {
      await page.getByLabel('Friend code or invite link').fill('abcdef123456')
      await page.getByRole('button', { name: 'Check invite' }).click()
      await page.getByRole('status').filter({ hasText: 'Checking friend invite…' }).waitFor()
      await focus(page)
      await restore(page)
      await foreground(page)
      assert.equal(fixture.authReads(), 1)
      assert.equal(await page.locator('[data-playing="true"]').count(), 1)
    } finally {
      inviteResponse.resolve()
    }
    await page.getByRole('heading', { name: 'Could not open duel' }).waitFor()
    assert.equal(fixture.authReads(), 1)
  })

  for (const transition of ['foreground', 'refocus', 'restore']) {
    await check('A distinct ' + transition + ' while a check is pending verifies the newest account before reveal',
      '/delete-account', async (page, fixture) => {
        await password(page).fill('private-draft')
        const held = fixture.holdSession()
        await focus(page)
        await held.started
        fixture.switchAccount()
        if (transition === 'foreground') await foreground(page)
        else if (transition === 'restore') await restore(page)
        else {
          await page.evaluate(() => window.dispatchEvent(new Event('blur')))
          await focus(page)
        }
        await page.evaluate(() => {
          const draft = document.querySelector('[name=currentPassword]')
          window.oldDraftShown = false
          new MutationObserver(() => {
            if (draft.getClientRects().length) window.oldDraftShown = true
          }).observe(document.body, { attributes: true, childList: true, subtree: true })
        })
        held.release({ user: first })
        await page.getByText('Checking your session…').waitFor({ state: 'hidden' })
        assert.equal(await page.evaluate(() => window.oldDraftShown), false)
        assert.equal(fixture.authReads(), 3)
        await page.getByText(second.username, { exact: true }).first().waitFor()
        assert.equal(await password(page).inputValue(), '')
      })
  }

  await check('A same-player return keeps the chosen game and partial friend code', '/mobile/online?tab=play', async (page, fixture) => {
    const input = page.getByLabel('Friend code or invite link')
    const game = page.locator('[data-duel-game="connect-4"]')
    await game.click()
    await input.fill('abc123')
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    assert.equal(await input.isVisible(), false)
    held.release()
    await input.waitFor()
    assert.equal(await input.inputValue(), 'abc123')
    assert.equal(await game.getAttribute('aria-pressed'), 'true')
    assert.equal(fixture.inviteReads(), 0)
    fixture.switchAccount()
    const switched = fixture.holdSession()
    await foreground(page)
    await switched.started
    switched.release()
    await input.waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await game.getAttribute('aria-pressed'), 'false')
  })

  await check('A same-player return preserves the tournament filter', '/mobile/online?tab=tournaments', async (page, fixture) => {
    const filter = page.getByLabel('Tournament game')
    await filter.selectOption('connect-4')
    const held = fixture.holdSession()
    await focus(page)
    await held.started
    assert.equal(await filter.isVisible(), false)
    held.release()
    await filter.waitFor()
    assert.equal(await filter.inputValue(), 'connect-4')
    fixture.switchAccount()
    const changed = fixture.holdSession()
    await restore(page)
    await changed.started
    changed.release()
    await filter.waitFor()
    assert.equal(await filter.inputValue(), '')
  })

  console.log('Mobile session resume:', passed, 'passed,', failed, 'failed')
  if (failed) process.exitCode = 1
} finally {
  await browser?.close()
  await vite?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(cacheDir, { recursive: true, force: true })
}
