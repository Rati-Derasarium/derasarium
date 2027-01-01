// Assemble a portable review copy using only the verified local preview inventory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { games } from '../../client/src/mobile/practiceCatalog.ts'
import pkg from '../package.json' with { type: 'json' }
import listing from './listing.en-US.json' with { type: 'json' }

const bytes = name => readFileSync(new URL('../out/store-preview/' + name, import.meta.url))
const preview = JSON.parse(bytes('preview.json'))
assert.equal(preview.version, pkg.version, 'Regenerate store assets for this version')
assert.deepEqual(JSON.parse(bytes('listing.en-US.json')), listing)
assert.equal(preview.files.length, 17)
assert.equal(new Set(preview.files.map(item => item.file)).size, 17)
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
function image(name) {
  assert.match(name, /^[a-z0-9-]+\.png$/)
  const meta = preview.files.find(item => item.file === name)
  assert.ok(meta, name)
  const data = bytes(name)
  assert.equal(createHash('sha256').update(data).digest('hex'), meta.sha256, name)
  return '<img loading="lazy" width="' + meta.width + '" height="' + meta.height + '" alt="' +
    escape(meta.alt) + '" src="data:image/png;base64,' + data.toString('base64') + '">'
}

const actions = {
  'competitive-sudoku': 'Add two pencil marks, enter a value and finish the grid.',
  'stack-tower': 'Drop a block, pause and resume. Start another run.',
  'neon-snake': 'Swipe to turn twice and check edge input.',
  'blitz-chess': 'Make a legal opening move and wait for the reply.',
  '2048-blitz': 'Swipe to merge a pair. Check the new score.',
  'georgian-joker': 'Play a Quick deal, bid and check the scorecard after the hand.',
  'dusk-clash': 'Guard, dodge and chain strikes in a martial arts duel.',
  'energy-fight': 'Start Skybreak, fly with the pad, fire a blast and teleport to your shot. Pause and resume.',
  'rock-paper-scissors': 'Lock in a sign and beat the computer to three round wins.',
  'tideglass': 'Connect each pair of beacons through matching lenses and light every tile.',
  'spot-the-difference': 'Play five rounds and check the result.',
  'connect-4': 'Drop a piece and check the computer responds.',
  'memory-heist': 'Watch a sequence and enter an answer.',
  lexiduel: 'Complete a word round with the on-screen keyboard.',
  'prism-drop': 'Hold, move and drop a piece. Rotate the device.',
  checkers: 'Move a checker and wait for the computer.'
}
assert.deepEqual(Object.keys(actions).sort(), games.map(game => game.id).sort())
const checks = [
  ['Fresh launch', 'Open the installed app without a connection. Check the full library and both orientations.'],
  ['Accessibility', 'Increase text size, use VoiceOver or TalkBack, and check focus through Settings, Pause and Replay.'],
  ['Interruptions', 'Switch apps during practice. Resume, change sound, add a favorite and relaunch. Check saved preferences.'],
  ...games.map(game => [game.title, actions[game.id]]),
  ['System controls', 'Check Back or dismiss, safe areas, keyboard dismissal and unresponsive taps near screen edges.'],
  ['After the staging hold', 'With authorized test accounts, verify login, recovery, sign-out and account switching.'],
  ['Network recovery', 'After the hold, interrupt a duel, reconnect and confirm the result with both players.'],
  ['Bracket', 'After the hold, check entry confirmation, cancel, rejoin and confirm results and coins on both devices.'],
  ['Deletion', 'After the hold, check receipt access only on a disposable account. Keep all reference numbers private.'],
]
const tasks = checks.map(([label, text], i) =>
  '<label><span><strong>' + escape(label) + '</strong>' + escape(text) +
  '</span><select data-test="' + i + '" aria-label="' + escape(label) + '">' +
  ['Untested', 'Pass', 'Fail', 'Blocked'].map(x => '<option>' + x + '</option>').join('') +
  '</select></label>').join('')
const review = readFileSync(new URL('./REVIEW.md', import.meta.url), 'utf8')
const holds = [...review.matchAll(/^- \[ \] (.+)$/gm)].map(([, line]) =>
  '<li>' + escape(line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')) + '</li>')
assert.ok(holds.length)
const gallery = ['play-phone', 'iphone', 'ipad'].map((device, index) =>
  '<details><summary>' + ['Android phone', 'iPhone', 'iPad'][index] + '</summary><div class="shots">' +
  ['01-library', '02-sudoku', '03-tideglass', '04-prism', '05-tower'].map(label =>
    image(device + '-' + label + '.png')).join('') + '</div></details>').join('')
const sections = {
  icon: image('play-icon.png'), hero: image('play-feature.png'), version: pkg.version,
  tasks, holds: holds.join(''), count: holds.length, gallery, listing: escape(listing.description),
}
const template = readFileSync(new URL('./field-guide.html', import.meta.url), 'utf8')
writeFileSync(new URL('../out/field-guide.html', import.meta.url), template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
  assert.ok(Object.hasOwn(sections, key))
  return String(sections[key])
}))
console.log('Field guide verified', preview.files.length, 'images,', checks.length, 'device checks and', holds.length, 'holds')
