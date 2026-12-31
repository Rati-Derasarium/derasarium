// Requires a loopback Vite client and local API. All four seats are separate guests.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const url = 'http://127.0.0.1:5173/play/georgian-joker'
const folder = 'Temp/joker-online'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
const states = []
let pages = []
const all = (fn) => Promise.all(pages.map(fn))
const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
const snap = (p, name) => p.screenshot({ path: folder + '/' + name + '.jpg', quality: 90 })
const cards = (p) => p.locator('.gj-hand button').evaluateAll((buttons) => buttons.map((b) => b.ariaLabel))
try {
  pages = await Promise.all(
    [
      [1280, 800],
      [390, 844],
      [320, 568],
      [740, 360],
    ].map(async ([width, height], i) => {
      const p = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', hasTouch: i !== 0 })
      p.setDefaultTimeout(12000)
      p.on('pageerror', (err) => errors.push(err.message))
      p.on('websocket', (ws) =>
        ws.on('framereceived', ({ payload }) => {
          if (typeof payload !== 'string' || !payload.startsWith('42["joker:state",')) return
          const view = JSON.parse(payload.slice(2))[1]
          states[i] = view
          if (
            view?.game &&
            ('hands' in view.game || 'seed' in view.game || view.game.counts[0] !== view.game.hand.length)
          )
            errors.push('Unredacted or inconsistent view')
        }),
      )
      await p.goto(url)
      await p.getByText('Find a table').waitFor()
      return p
    }),
  )
  const host = pages[0]
  await click(host, 'Resume my table')
  await host.getByText('No active table to resume.').waitFor()
  await host.getByText('Find a table').click()
  await click(host, 'Cancel search')
  console.log('PASS public queue cancellation and empty resume')
  await click(host, 'Private table')
  await click(host, 'Create private table')
  const code = await host.locator('.gj-invite strong').innerText()
  assert.match(code, /^[A-F0-9]{12}$/)
  await host.reload()
  assert.equal(await host.locator('.gj-invite strong').innerText(), code)
  await pages[1].goto(url + '#join/' + code)
  assert.equal(await pages[1].getByLabel('Table code').inputValue(), code)
  await click(pages[1], 'Join table')
  for (const p of pages.slice(2)) {
    await click(p, 'Private table')
    await p.getByLabel('Table code').fill(code)
    await click(p, 'Join table')
  }
  await all((p) => p.locator('[data-phase="bid"]').waitFor())
  assert.deepEqual(
    (await all(cards)).map((a) => a.length),
    [5, 5, 5, 5],
  )
  await all(async (p) => {
    await click(p, '‹ Leave')
    await click(p, 'Leave table')
    await click(p, 'Tournament')
  })
  console.log('PASS private table, waiting reload, invite, manual joins and exit')
  await all((p) => p.getByText('Enter Nines tournament').click())
  await all((p) => p.locator('[data-phase="bid"]').waitFor())
  const before = await all(cards)
  await pages[1].reload()
  await pages[1].locator('[data-phase="bid"]').waitFor()
  assert.deepEqual(await all(cards), before)
  assert.equal(states.filter((v) => v?.game?.hand.length === 9 && v.format === 'tournament' && !v.code).length, 4)
  assert.equal(new Set(states.flatMap((v) => v.game.hand.map((c) => c.rank + c.suit))).size, 36)
  await all((p, i) => snap(p, 'bid' + i))
  console.log('PASS tournament, private hands and active reconnect')
  let bids = 0,
    plays = 0
  const end = Date.now() + 240000
  while (Date.now() < end) {
    assert.deepEqual(errors, [])
    const choices = await all((p) =>
      p.evaluate(() => {
        const phase = document.querySelector('.gj')?.dataset.phase
        return document.querySelector('.gj-controls .gj-options button:enabled,.gj-hand button:enabled')
          ? phase
          : phase === 'over'
            ? 'over'
            : null
      }),
    )
    if (choices.every((c) => c === 'over')) break
    const next = choices.findIndex((c) => c === 'bid' || c === 'play')
    if (next < 0) {
      await wait(120)
      continue
    }
    const p = pages[next]
    if (plays === 2 && choices[next] === 'play') await all((q, i) => snap(q, 'play' + i))
    const action = await p.evaluate(() => {
      const bid = document.querySelector('.gj-controls .gj-options button:enabled')
      const card = document.querySelector('.gj-hand button:enabled')
      if (bid) {
        bid.click()
        return 'bid'
      }
      if (card) {
        card.click()
        return 'play'
      }
    })
    if (action === 'bid') bids++
    if (action === 'play') {
      plays++
      await p.evaluate(() =>
        document.querySelector('dialog[open] .gj-primary,dialog[open] .gj-options:nth-of-type(2) button')?.click(),
      )
      if (plays % 36 === 0) console.log('Hand', plays / 36, 'complete')
    }
    await wait(65)
  }
  assert.equal(bids, 16)
  assert.equal(plays, 144)
  await all((p) => p.locator('[data-phase="over"]').waitFor())
  assert.deepEqual(errors, [])
  const first = states[0]
  assert.equal(first.game.history.length, 4)
  const top = Math.max(...first.game.scores)
  for (const v of states) {
    assert.equal(v.id, first.id)
    assert.deepEqual(
      v.winners,
      v.game.scores.flatMap((n, i) => (n === top ? [i] : [])),
    )
    const offset = (first.game.dealer - v.game.dealer + 4) % 4
    assert.deepEqual(v.game.scores, [...first.game.scores.slice(offset), ...first.game.scores.slice(0, offset)])
  }
  await snap(host, 'final')
  await all((p) => click(p, 'Back to lobby'))
  await all((p) => p.locator('.gj-tabs').waitFor())
  console.log('PASS 16 bids, 144 plays, four matching scorecards and return to lobby')
} catch (e) {
  await all((p, i) => snap(p, 'fail' + i).catch(() => {}))
  console.error(
    errors,
    states.map((v) => v && [v.game?.phase, v.game?.turn, v.revision]),
  )
  throw e
} finally {
  await browser.close()
}
