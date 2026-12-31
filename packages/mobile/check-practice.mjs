import assert from 'node:assert/strict'
import { GAME_MANIFESTS, SPOT_COOLDOWN_MS, SPOT_HIT, SPOT_MISS, SPOT_REVEAL_MS, SPOT_ROUNDS, SPOT_ROUND_MS, SPOT_TARGETS } from '@derasarium/shared'
import { games } from '../client/src/mobile/practiceCatalog.ts'
import { clues, dictionary, letterScore, words } from '../client/src/mobile/puzzles/wordRules.ts'
import { advance, initial, makeTour, points, tap } from '../client/src/mobile/puzzles/spotRules.ts'

let checked = 0
function expect(actual, expected) {
  assert.deepEqual(actual, expected)
  checked++
}
const byId = entries => entries.map(({ id, title }) => id + '/' + title).sort()
expect(byId(games), byId([...GAME_MANIFESTS, { id: 'georgian-joker', title: 'Georgian Joker' }]))
expect(games.length, 16)
expect(words.every(word => dictionary.has(word) && /^[A-Z]{5}$/.test(word)), true)
expect(new Set(words).size, words.length)
expect(clues('APPLE', 'ALLEY'), ['correct', 'present', 'absent', 'present', 'absent'])
expect(clues('SHEEP', 'EEEEE'), ['absent', 'absent', 'correct', 'correct', 'absent'])
expect(letterScore(['ALLEY', 'APPLE'].map(guess => ({ guess, feedback: clues('APPLE', guess) }))), 8)

const tour = makeTour(2026)
expect(tour.length, SPOT_ROUNDS)
expect(new Set(tour.map(round => round.scene)).size, SPOT_ROUNDS)
expect(makeTour(2026), tour)
const first = tour[0].changes
const miss = tap(initial, first, 0, 0)
expect(miss.score, -SPOT_MISS)
expect(tap(miss, first, ...points[first[0]]), miss)
const hit = advance(tap(initial, first, ...points[first[0]]), SPOT_COOLDOWN_MS)
expect(tap(hit, first, ...points[first[0]]), hit)
let game = initial
for (const { changes } of tour) {
  expect(new Set(changes).size, SPOT_TARGETS)
  for (const i of changes) {
    game = tap(game, changes, ...points[i])
    if (game.phase === 'play') game = advance(game, SPOT_COOLDOWN_MS)
  }
  expect(game.phase, 'reveal')
  expect(game.found.length, SPOT_TARGETS)
  game = advance(game, SPOT_REVEAL_MS)
}
expect(game.phase, 'done')
expect(game.score, SPOT_TARGETS * SPOT_ROUNDS * SPOT_HIT)
expect(advance(game, 1000), game)
expect(advance(initial, SPOT_ROUND_MS).phase, 'reveal')
console.log('Catalog and practice rules:', checked, 'passed, 0 failed')
