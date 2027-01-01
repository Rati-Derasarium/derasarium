// Exercise the additional games using only the same controls a player sees.
// The original Sudoku and Tower flows are checked separately by each host.
export async function playLibrary(page, check, screenshot) {
  const find = selector => page.locator(selector)
  const button = name => page.getByRole('button', { name, exact: true })
  const library = find('[data-mobile-library]')
  await library.waitFor()
  for (const [name, size] of [['Board', 4], ['Puzzle', 4], ['Arcade', 8], ['All', 16]]) {
    await button(name).tap()
    check(name + ' filter', await find('[data-game-id]').count() === size)
  }
  const screens = {
    'blitz-chess': '[data-square="e2"]',
    'checkers': '[data-square="a3"]',
    'connect-4': '[aria-label="Drop in column 4"]',
    'lexiduel': '.ld-key',
    'spot-the-difference': '.local-spot__picture',
    'prism-drop': '[data-prism-action="hardDrop"]',
    '2048-blitz': '[aria-label="2048 board"]',
    'neon-snake': '.arcade-snake-stage button',
    'memory-heist': '.arcade-heist-stage button',
    'dusk-clash': '[data-dusk="start"]',
    'energy-fight': '.sb-intro .sb-go',
    'rock-paper-scissors': '[data-throw="rock"]',
    'tideglass': '[data-tide="voyage"]',
    'georgian-joker': '.gj-lobby .gj-primary',
  }
  for (const [id, selector] of Object.entries(screens)) {
    await find('[data-game-id="' + id + '"]').tap()
    await find(selector).first().waitFor()
    check(id + ' opens and fits', await page.evaluate(() => {
      const player = document.querySelector('.mobile-player')
      return player.scrollWidth <= player.clientWidth && !document.querySelector('main [role="alert"]')
    }))
    if (screenshot) {
      const size = page.viewportSize()
      await page.setViewportSize({ width: 844, height: 390 })
      check(id + ' landscape', await page.evaluate(() => {
        const player = document.querySelector('.mobile-player')
        return player.scrollWidth <= player.clientWidth
      }))
      await page.setViewportSize(size)
    }
    await button('Pause').tap()
    await button('Resume').tap()
    if (screenshot) await screenshot(id)
    if (id === 'blitz-chess' || id === 'checkers' || id === 'connect-4') {
      await find(selector).tap()
      if (id !== 'connect-4') {
        const target = find('[data-square="' + (id === 'checkers' ? 'b4' : 'e4') + '"]')
        check(id + ' legal destination', await target.getAttribute('data-target') === 'true')
        await target.tap()
      }
      const players = find('.offline-board__player')
      await page.waitForFunction(() =>
        document.querySelector('.offline-board__player:first-child')?.dataset.active === 'true' &&
        document.querySelector('[data-last="true"]'))
      check(id + ' computer replies', await players.first().getAttribute('data-active') === 'true')
    } else if (id === 'lexiduel') {
      const guess = async word => {
        for (const letter of word) await find('.ld-key').filter({ hasText: new RegExp('^' + letter) }).first().tap()
        await button('Submit guess').tap()
      }
      await guess('AAAAA')
      const rejection = find('[data-testid="lexiduel-error"]')
      await rejection.waitFor()
      check('invalid word rejected', (await rejection.innerText()).includes('offline dictionary'))
      for (let i = 0; i < 5; i++) await button('Backspace').tap()
      for (const word of ['CRANE', 'STARE', 'PLANE', 'SPOON', 'BREAD', 'LIGHT']) {
        await guess(word)
        if (await button('New word').isVisible()) break
      }
      await button('New word').tap()
      check('LexiDuel replay', await find('.ld-reveal').count() === 0)
    } else if (id === 'spot-the-difference') {
      await find(selector).first().tap({ position: { x: 15, y: 15 } })
      await find('.local-spot__info').getByText('-25', { exact: true }).waitFor()
      check('Spot miss', (await find('.local-spot__info').innerText()).includes('-25'))
    } else if (id === 'prism-drop') {
      const board = await find('.arcade-prism-board').boundingBox()
      check('Prism playfield uses phone width', board.width >= 135 && board.height >= 270)
      await find(selector).tap()
      await page.waitForFunction(() => document.querySelectorAll('.arcade-prism-board [data-piece]:not([data-ghost])').length >= 4)
      await find('[data-prism-action="holdPiece"]').tap()
      await find('[data-prism-action="holdPiece"]:disabled').waitFor()
      check('Prism hold locked until next drop', await find('[data-prism-action="holdPiece"]').isDisabled())
    } else if (id === '2048-blitz') {
      const cells = find('.arcade-blitz-board [role="gridcell"]')
      const values = () => cells.evaluateAll(list => list.map(cell => cell.getAttribute('aria-label')).join(','))
      const before = await values()
      for (const direction of ['up', 'left', 'down', 'right']) {
        await find('[data-direction="' + direction + '"]').tap()
        if (before !== await values()) break
      }
      check('2048 board moves', await cells.count() === 16 && before !== await values())
    } else if (id === 'neon-snake') {
      await button('Start run').tap()
      await find('[data-direction="up"]:enabled').tap()
      check('Snake turn', await find('canvas[aria-label="Temple arena"]').isVisible())
    } else if (id === 'georgian-joker') {
      await button('Rules').tap()
      await page.keyboard.press('Escape')
      await find('.gj-sheet').waitFor({ state: 'detached', timeout: 3000 })
      check('Escape dismisses only the Joker rules', await find('dialog[open]').count() === 0 && await find(selector).isVisible())
      if (await page.evaluate(() => typeof window.fireApp === 'function')) {
        await button('Rules').tap()
        await page.evaluate(() => window.fireApp('backButton'))
        await find('.gj-sheet').waitFor({ state: 'detached', timeout: 3000 })
        check('Android Back dismisses only the Joker rules', await find('dialog[open]').count() === 0 && await find(selector).isVisible())
      }
      await find('.gj-replace, .gj-lobby:not(:has(.gj-replace)) .gj-primary').tap()
      check('Quick deals five playable faces', await find('.gj-hand .gj-card').count() === 5)
      await button('Bid 1').tap()
      await find('.gj-hand button:enabled').first().waitFor()
      check('Bid passes around the table', await find('.gj-hand button:enabled').count() === 5)
    } else if (id === 'dusk-clash') {
      await find(selector).tap()
      await find('[data-dusk="punch"]').tap()
      await find('[data-dusk="dodge"]').tap()
      check('Dusk Clash touch controls', await find('[data-dusk="kick"]').isVisible())
    } else if (id === 'energy-fight') {
      check('Energy Fight opens Skybreak', await page.getByRole('heading', { name: 'Skybreak', exact: true }).isVisible())
      await button('Start fight').tap()
      const game = find('.sb-game[data-hp]')
      const pad = find('.sb-game [data-key="pad"]')
      await game.waitFor()
      const fits = () => game.evaluate(arena => {
        const box = arena.getBoundingClientRect()
        const header = document.querySelector('.mobile-top').getBoundingClientRect()
        return Math.abs(box.top - header.bottom) <= 1 && Math.abs(box.bottom - innerHeight) <= 1 &&
          Math.abs(box.left) <= 1 && Math.abs(box.right - innerWidth) <= 1 &&
          [...arena.querySelectorAll('[data-key]')].every(control => {
            const rect = control.getBoundingClientRect()
            return rect.width >= 44 && rect.height >= 44 &&
              rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom
          })
      })
      check('Skybreak arena and controls fit portrait', await fits())
      await pad.tap()
      await find('[data-sky="hint"]').waitFor({ state: 'hidden' })
      check('Skybreak touch pad starts flight', await pad.isVisible())
      await button('Blast').tap()
      await find('[data-key="blink"].is-linked').waitFor()
      check('Skybreak blast creates a teleport target', await find('[data-key="blink"].is-linked').isVisible())
      await button('Teleport').tap()
      await page.waitForFunction(() => {
        const blink = document.querySelector('.sb-game [data-key="blink"]')
        return blink && Number(blink.style.getPropertyValue('--ready')) < 1
      })
      check('Skybreak teleport consumes the target', !await find('[data-key="blink"].is-linked').isVisible())
      await button('Pause').tap()
      check('Skybreak pauses through the mobile menu', await game.getAttribute('inert') !== null)
      const time = Number(await find('[data-sky="time"]').textContent())
      await button('Resume').tap()
      await page.waitForFunction(previous => Number(document.querySelector('[data-sky="time"]')?.textContent) < previous, time)
      check('Skybreak resumes through the mobile menu', await game.getAttribute('inert') === null)
      const size = page.viewportSize()
      await page.setViewportSize({ width: size.height, height: size.width })
      check('Skybreak arena and controls fit landscape mid-flight', await fits())
      await page.setViewportSize(size)
    } else if (id === 'rock-paper-scissors') {
      await find(selector).tap()
      check('Rock locks the round', await find(selector).isDisabled())
      await find('[data-round="2"]').waitFor()
      check('Next throw is available', await find(selector).isEnabled())
    } else if (id === 'tideglass') {
      await find(selector).tap()
      await find('[data-beacon]').first().tap()
      await find('[data-tide="undo"]:enabled').waitFor()
      await find('[data-tide="undo"]').tap()
      check('Tideglass restores the chart', await find('[data-tide="undo"]').isDisabled() && await find('[data-beacon]').count() === 6)
    } else {
      await button('Start case file').tap()
      check('Heist observation starts', !await button('Start case file').isVisible())
      if (screenshot) {
        await screenshot('heist-evidence')
        const answer = find('[data-heist-answer]:enabled').first().or(button('Confirm pin'))
        await answer.tap({ timeout: 35000 })
        await find('.arcade-hint').filter({ hasText: 'Evidence' }).waitFor()
        check('Heist answer reveals evidence', await find('.arcade-hint').filter({ hasText: 'Evidence' }).isVisible())
      }
    }
    await find('[data-mobile-back]').tap()
    await button('Leave game').tap()
    await library.waitFor()
    check(id + ' cleans up', await find('.mobile-game').count() === 0 && await find('canvas').count() === 0)
  }
}
