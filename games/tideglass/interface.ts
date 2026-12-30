import { VOYAGE_LENGTH, type TideglassMode, type readLog } from './records'

export const names = [
  'Quiet Inlet', 'Driftwood', 'Seal Rock', 'Sailmaker', 'The Jetty', 'Tern Strait',
  'Salt Wind', 'Lantern Bay', 'Starboard', 'Copper Shoal', 'Glasswater', 'Breakwater',
  'North Reach', 'Run Aground', 'Black Sands', 'Windward', 'White Caps', 'The Crossing',
  'Compass Rose', 'Split Current', 'The Narrows', 'Deep Sound', 'Cold Harbor', 'First Watch',
  'Wind Reader', 'Lunar Tide', 'Stone Arch', 'Night Ferry', 'Gull Rock', 'Sea Smoke',
  'Old Compass', 'Final Sounding', 'Turn of Tide', 'Distant Bell', 'High Water', 'Homeward',
]
export const pad = (n: number) => String(n).padStart(2, '0')
export const clock = (s: number) => pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60))
type Book = ReturnType<typeof readLog>

const icons = {
  back: 'M19 12H5m7-7-7 7 7 7',
  next: 'M5 12h14m-7-7 7 7-7 7',
  sound: 'M4 9h4l5-4v14l-5-4H4zM16 9q3 3 0 6M19 6q6 6 0 12',
  muted: 'M4 9h4l5-4v14l-5-4H4zM17 10l5 5m0-5-5 5',
  moon: 'M20.8 13.6A9 9 0 0 1 10.4 3.2 9 9 0 1 0 20.8 13.6Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  help: 'M9 9a3 3 0 1 1 5 2.2c-1.5 1.2-2 1.2-2 2.8m0 3v.1M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0Z',
  pause: 'M8 5v14m8-14v14',
  play: 'm7 4 12 8-12 8z',
  undo: 'M4 9h10a6 6 0 0 1 0 12h-3M9 4 4 9l5 5',
  clear: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5',
  hint: 'M9 17v-1q0-1.5-1.6-3a6.6 6.6 0 1 1 9.2 0Q15 14.5 15 16v1zm1 4h4',
  clock: 'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM10 2h4m-2 4V2m5 6 2-2m-7 8 3-4',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-13 5 2 2 5-4',
  chart: 'm2 5 6-2 8 3 6-2v15l-6 2-8-3-6 2zm6-2v15m8-12v15',
  close: 'M5 5l14 14M5 19 19 5',
  lock: 'M6 10h12v10H6zM8 10V7a4 4 0 1 1 8 0v3',
  zoom: 'M9 3H3v6m18 0V3h-6M3 15v6h6m12-6v6h-6',
  focus: 'M9 3v6H3m12-6v6h6M9 21v-6H3m12 0h-6v6',
  compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 1v4m0 14v4M1 12h4m14 0h4M16 8l-2 6-6 2 2-6z',
  invite: 'M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Zm3 3h6m-3-3v6',
  check: 'M4 12l5 5L20 6',
}

type Icon = keyof typeof icons
export const icon = (key: Icon) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${icons[key]}"/></svg>`

export function button(action: string, label: string, glyph?: Icon, css = '') {
  return `<button type="button" data-tide="${action}" class="tg-button ${css}">${glyph ? icon(glyph) : ''}<span>${label}</span></button>`
}

export function tool(action: string, label: string, glyph: Icon) {
  return `<button type="button" data-tide="${action}" aria-label="${label}" title="${label}" class="tg-tool">${icon(glyph)}</button>`
}

export const stars = (score: number) => `<span class="tg-stars" aria-label="${score} of 3 stars">${'★'.repeat(score)}<span>${'☆'.repeat(3 - score)}</span></span>`

function mode(action: 'voyage' | 'daily' | 'sprint', glyph: Icon, title: string, hint: string, record: string) {
  return `<button type="button" class="tg-pick" data-tide="${action}">
    ${icon(glyph)}
    <span><strong>${title}</strong><span>${hint}</span><small>${record}</small></span>
    ${icon(action === 'voyage' ? 'play' : 'next')}
  </button>`
}

export function menu(log: Book, first: number, today: string, canInvite: boolean) {
  const done = log.stars.filter(Boolean).length
  const earned = log.stars.reduce((total, count) => total + count, 0)
  const voyage = done === VOYAGE_LENGTH ? 'Replay voyage' : done ? 'Continue voyage' : 'Start voyage'
  const dailyDone = log.day === today
  const sprint = log.sprint ? 'Best · ' + log.sprint + (log.sprint === 1 ? ' chart' : ' charts') : 'Set a personal best'
  return `<section class="tg-launch" data-lobby="tideglass" aria-label="Tideglass practice">
    <h1>Tideglass</h1>
    <p>Join matching beacons through their lenses. Light every tile without crossing paths.</p>
    <div role="group" aria-label="Practice modes">
      ${mode('voyage', 'compass', voyage, pad(first + 1) + ' · ' + names[first], earned + ' / ' + VOYAGE_LENGTH * 3 + ' stars')}
      ${mode('daily', dailyDone ? 'check' : 'calendar', 'Daily chart', 'A new puzzle every day at midnight UTC.',
        dailyDone ? 'Solved · ' + clock(log.dailyTime) + ' best' : 'Ready to play')}
      ${mode('sprint', 'clock', '3 min sprint', 'Finish as many charts as you can.', sprint)}
    </div>
    <footer>
      <button type="button" data-tide="atlas">${icon('chart')} Chart book · ${done}/${VOYAGE_LENGTH}</button>
      ${canInvite ? '<button type="button" data-tide="invite">' + icon('invite') + ' Challenge a friend</button>' : ''}
    </footer>
  </section>`
}

export function playPanel(mode: TideglassMode | 'Duel', index: number, day: string) {
  const voyage = mode === 'Voyage', daily = mode === 'Daily', duel = mode === 'Duel'
  const title = voyage ? names[index] : daily ? 'Daily chart' : duel ? 'Chart race' : 'Sprint'
  const kicker = voyage ? 'Voyage &nbsp; · &nbsp; ' + pad(index + 1) + ' / 36' : daily ? day + ' &nbsp; · &nbsp; UTC' : 'Tideglass &nbsp; · &nbsp; ' + mode
  return `<div class="tg-title tg-play-title">
    <div class="tg-eyebrow">${kicker}</div><h2>${title}</h2>
  </div>
  <div class="tg-dock">
    <div class="tg-score">
      <span><b data-stat="pairs"></b>Pairs</span>
      <span><b data-stat="tiles"></b>Tiles</span>
      ${duel || mode === 'Sprint' ? '<span><b data-stat="points"></b>' + (duel ? 'You / Rival' : 'Charts') + '</span>' : ''}
      <span><b data-stat="time"></b>${duel || mode === 'Sprint' ? 'Time left' : 'Time'}</span>
    </div>
    <div class="tg-progress"><i></i></div>
    <div class="tg-tip" role="status" aria-live="polite"></div>
    <div class="tg-row tg-commands">
      ${button('undo', 'Undo', 'undo')}
      ${button('clear', 'Reset', 'clear')}
      ${duel || mode === 'Sprint' ? '' : button('hint', 'Hint', 'hint')}
    </div>
  </div>`
}

export function atlas(log: Book, first: number) {
  const starsTotal = log.stars.reduce((a, b) => a + b, 0)
  return `<div class="tg-eyebrow">Voyage &nbsp; · &nbsp; ${starsTotal} / 108 stars</div><h2>Chart book</h2>
  <div class="tg-atlas">${names.map((name, n) => {
    const earned = log.stars[n]
    const locked = n > first && !earned
    return `<button type="button" data-tide="level-${n}" ${locked ? 'disabled' : ''} title="${name}" aria-label="Chart ${n + 1}, ${name}, ${locked ? 'locked' : earned + ' stars'}" ${n === first ? 'aria-current="step"' : ''}>
    ${pad(n + 1)}${locked ? icon('lock') : stars(earned)}</button>`
  }).join('')}</div>
  <p>Finish each chart to unlock the next. Earn three stars by linking each pair in one route without a hint.</p>
  <p>Best sprint &nbsp; ${log.sprint} &nbsp; · &nbsp; Daily charts &nbsp; ${log.daily}</p>`
}

export function guide(duel: boolean, sprint: boolean) {
  return `<div class="tg-eyebrow">Tideglass</div><h2>How to play</h2>
    <ol class="tg-steps">
      <li><strong>Match the symbols.</strong> Drag from one large beacon to its twin, or tap a path one tile at a time.</li>
      <li><strong>Pass through every small lens</strong> with the same symbol. Move along shared edges. Routes cannot cross or pass over a reef marked ×.</li>
      <li><strong>Light every glass tile.</strong> To change a path, trace back, tap a strand to trim it, or restart from a beacon.</li>
    </ol>
    <p>${duel ? 'Most complete charts in three minutes wins. The duel clock keeps running.' :
      sprint ? 'Complete as many charts as you can in three minutes. Each chart scores one point.' :
      'Hint shows a possible route. For three stars, finish each pair in one route without a hint.'}</p>
    <p class="tg-keys">Arrows move. Q, E, Z and C move diagonally. Enter selects a tile. Ctrl + Z undoes a move.</p>`
}
