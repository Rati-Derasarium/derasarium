// After the client build run node scripts/georgian-joker-browser.mjs.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import express from 'express'
import { once } from 'node:events'
import { resolve } from 'node:path'
mkdirSync('Temp/joker', { recursive: true })
const app = express()
app.use(express.static('packages/client/dist'))
app.get('/practice/georgian-joker', (_req, res) => res.sendFile(resolve('packages/client/dist/index.html')))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
;(async () => {
  const b = await chromium.launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    }),
    p = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(8000)
  await p.addInitScript(() => {
    const orig = window.setTimeout
    window.setTimeout = (f, t, ...args) => orig(f, window.fast && (t === 620 || t === 1650) ? 10 : t, ...args)
  })
  const loc = (s) => p.locator(s),
    tap = (s) => loc(s).first().tap()
  const button = (name) => p.getByRole('button', { name, exact: true })
  const shot = async (n) => p.screenshot({ path: 'Temp/joker/' + n + '.jpg', quality: 90 })
  await p.goto('http://127.0.0.1:' + server.address().port + '/practice/georgian-joker')
  await loc('.gj-lobby').waitFor()
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [740, 360],
    [1280, 790],
  ]) {
    await p.setViewportSize({ width, height })
    assert.ok(
      await loc('.gj').evaluate((el) => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight),
      'menu fits ' + width,
    )
    await shot('menu' + width)
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await tap('.gj-modes button:last-child')
  await loc('select').selectOption('first')
  await tap('.gj-replace, .gj-lobby:not(:has(.gj-replace)) .gj-primary')
  assert.equal(await loc('.gj-hand button').count(), 3)
  await tap('.gj-options button')
  assert.equal(await loc('.gj-hand button').count(), 9)
  await button('Bid 1').tap()
  await button('Scores').tap()
  await button('Close').tap()
  await loc('.gj-hand button:enabled').first().waitFor()
  await tap('.gj-hand button:enabled')
  if (await loc('dialog').count()) await tap('dialog .gj-options:last-child button')
  await loc('[data-phase=trick]').waitFor()
  await shot('trick')
  await p.setViewportSize({ width: 1280, height: 790 })
  await shot('trickwide')
  await tap('.gj-bar button')
  await button('Leave table').click()
  await p.reload()
  await p.getByText('Resume Nines').click()
  await loc('.gj-table').waitFor()
  assert.equal(await loc('.gj-hand button').count(), 8)
  await tap('.gj-bar button')
  await button('Leave table').click()
  await p.evaluate(() => (window.fast = true))
  for (const [index, mode, w, h, total] of [
    [1, 'quick', 390, 844, 4],
    [2, 'classic', 1280, 790, 24],
    [3, 'nines', 740, 360, 4],
  ]) {
    await p.setViewportSize({ width: w, height: h })
    await tap('.gj-modes button:nth-child(' + index + ')')
    await tap('.gj-replace, .gj-lobby:not(:has(.gj-replace)) .gj-primary')
    let rows = 0
    for (let ticks = 0; ticks < 1600; ticks++) {
      const action = await p.evaluate(() => {
        const q = (s) => document.querySelector(s)
        const phase = q('.gj').dataset.phase
        if (phase === 'over') return 'over'
        if (phase === 'score') return 'score'
        const el =
          q('dialog .gj-options:last-child button,dialog .gj-primary') ||
          q('.gj-hand button:enabled') ||
          q('.gj-controls .gj-options button:enabled')
        el?.click()
        return el ? 'ok' : 'wait'
      })
      if (action === 'over') break
      if (action === 'score') {
        rows++
        if (rows === 1) await shot('score' + mode)
        await loc('.gj-summary .gj-primary').click()
      } else if (action === 'wait') await p.waitForTimeout(25)
    }
    assert.equal(rows, total)
    await button('Scores').click()
    assert.equal(await loc('.gj-sheet tbody tr').count(), total)
    await button('Close').click()
    await button('Play again').click()
    await tap('.gj-bar button')
    await button('Leave table').click()
    console.log(mode, rows, 'hands verified, replay and exit')
  }
  assert.deepEqual(errors, [])
  console.log('3/3 sessions, 0 page errors')
  await b.close()
  server.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
