// Render app screens from the built, local library. Never load a live service or an account.
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'
import mark from '../../client/src/components/brand-mark.json' with { type: 'json' }
import listing from './listing.en-US.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

const out = 'out/store-preview'
const profiles = [
  ['play-phone', 540, 960, 2],
  ['iphone', 440, 956, 3],
  ['ipad', 1376, 1032, 2],
]
const files = new Set(readdirSync('dist', { recursive: true })
  .filter(path => statSync(join('dist', path)).isFile()).map(path => path.replaceAll('\\', '/')))
const font = [...files].find(file => file.includes('space-grotesk') && file.endsWith('.woff2'))
assert.ok(font, 'Run the mobile build first')
const art = readFileSync('store/feature.html', 'utf8').replace('<!-- brand-mark -->',
  mark.map(({ d, fill }) => '<path d="' + d + '" fill="' + fill + '"/>').join(''))
const origin = 'https://localhost'
const errors = []
const inventory = []
mkdirSync(out, { recursive: true })

function save(file, data, width, height, alt) {
  const png = PNG.sync.read(data)
  assert.ok(png.width === width && png.height === height && data.length < 8 * 1024 * 1024, file)
  assert.equal(png.data.some((channel, i) => i % 4 === 3 && channel !== 255), false, 'unexpected transparency in ' + file)
  writeFileSync(join(out, file), data)
  inventory.push({ file, width, height, alt, sha256: createHash('sha256').update(data).digest('hex') })
}

async function open(width, height, deviceScaleFactor, artwork = false) {
  const page = await browser.newPage({
    deviceScaleFactor, viewport: { width, height }, isMobile: !artwork,
    hasTouch: !artwork, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      const name = url.pathname.slice(1) || 'index.html'
      if (artwork && name === 'feature') return route.fulfill({ body: art, contentType: 'text/html' })
      if (artwork && name === 'display.woff2') return route.fulfill({ path: join('dist', font) })
      if (files.has(name)) return route.fulfill({ path: join('dist', name) })
    }
    errors.push('Unexpected request ' + url.pathname)
    return route.abort()
  })
  await page.goto(artwork ? origin + '/feature' : origin)
  await page.evaluate(() => document.fonts.ready)
  return page
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  const page = await open(1024, 500, 1, true)
  await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
  save('play-feature.png', await page.screenshot(), 1024, 500, 'The Derasarium helmet surrounded by five games')
  await page.close()
  const icon = PNG.sync.read(readFileSync('home/icon-512.png'))
  save('play-icon.png', PNG.sync.write(icon, { colorType: 6 }), 512, 512, 'Crowned emerald helmet')
  for (const [platform, width, height, scale] of profiles) {
    const player = await open(width, height, scale)
    const find = selector => player.locator(selector)
    const capture = async (shot, alt) => {
      await player.evaluate(() => document.fonts.ready)
      assert.ok(await player.evaluate(() => {
        const root = document.querySelector('.mobile-player')
        return root.scrollWidth <= root.clientWidth && !document.querySelector('dialog[open],main [role="alert"]')
      }), shot)
      save(platform + '-' + shot + '.png', await player.screenshot(), width * scale, height * scale, alt)
    }
    const select = id => find('[data-game-id="' + id + '"]').tap()
    const leave = async () => {
      await find('[data-mobile-back]').tap()
      await player.getByRole('button', { name: 'Leave game', exact: true }).tap()
    }
    await find('[data-mobile-library]').waitFor()
    await player.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
    await capture('01-library', 'Choose a game to practice, play online or enter a tournament')
    await select('competitive-sudoku')
    // Each puzzle is new. The game hides candidates already ruled out by a clue.
    const cells = player.getByRole('gridcell')
    const clues = await cells.evaluateAll(list => list.map(cell =>
      cell.dataset.kind === 'clue' ? Number(cell.getAttribute('aria-label').slice(-1)) : 0))
    const row = i => Math.floor(i / 6)
    const region = i => Math.floor(row(i) / 2) * 2 + Math.floor(i % 6 / 3)
    const possibilities = clues.map((value, i) => value ? [] : [1, 2, 3, 4, 5, 6].filter(digit =>
      !clues.some((other, j) => other === digit && (row(i) === row(j) || i % 6 === j % 6 || region(i) === region(j)))))
    const index = possibilities.findIndex(values => values.length >= 2)
    assert.ok(index >= 0, 'No cell has two possible pencil marks')
    const digits = possibilities[index].slice(0, 2)
    await cells.nth(index).tap()
    await player.getByRole('button', { name: 'Pencil', exact: true }).tap()
    for (const digit of digits) await player.getByRole('button', { name: 'Pencil in ' + digit }).tap()
    assert.ok((await cells.nth(index).getAttribute('aria-label')).endsWith('notes ' + digits.join(', ')))
    assert.ok(await find('.sudoku__clocks').evaluate(el =>
      el.getBoundingClientRect().top >= document.querySelector('.mobile-top').getBoundingClientRect().bottom))
    await capture('02-sudoku', 'A six-by-six Sudoku grid with two pencil marks')
    await leave()
    await select('penalty-clash')
    await player.getByRole('button', { name: 'Start shootout' }).tap()
    await find('.arcade-penalty-zones button:enabled').first().waitFor()
    await capture('03-shootout', 'Pick a target for a penalty kick')
    await leave()
    await select('prism-drop')
    for (const offset of [-3, 3, 0, -3, 3, 0, 2]) {
      for (let i = 0; i < Math.abs(offset); i++) {
        await find('[data-prism-action="' + (offset > 0 ? 'moveRight' : 'moveLeft') + '"]').tap()
      }
      await find('[data-prism-action="hardDrop"]').tap()
    }
    await capture('04-prism', 'Colored shapes stacked on the Prism Drop board')
    await leave()
    await select('stack-tower')
    await find('[data-mobile-drop]:enabled').waitFor()
    await player.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await capture('05-tower', 'Line up the next block above the city in Stack Tower')
    await player.close()
    console.log(platform, '5 screens')
  }
  assert.deepEqual(errors, [])
  assert.equal(inventory.length, 17)
  writeFileSync(join(out, 'listing.en-US.json'), JSON.stringify(listing, null, 2) + '\n')
  writeFileSync(join(out, 'preview.json'), JSON.stringify({
    version: pkg.version, source: 'Local staging player rendered in Chromium. Validate and recapture on native devices before submission.',
    files: inventory,
  }, null, 2) + '\n')
  console.log('Store preview images:', inventory.length, 'passed, 0 failed')
} finally {
  await browser.close()
}
