import assert from 'node:assert/strict'
import { buildChart, isSolution, makePuzzle, neighbors } from '../games/tideglass/rules'
import type { TideglassPuzzle } from '@derasarium/shared'
import { TideglassEngine } from '../games/tideglass/engine'
import { layout } from '../games/tideglass/layout'
import { saveRun, readLog, saveTideglass, tideglassProgress, rating, VOYAGE_SEED } from '../games/tideglass/records'

let passed = 0
function check(label: string, ok: boolean) {
  assert.ok(ok, label)
  console.log('PASS ' + label)
  passed++
}

const boards = new Set<string>()
for (let i = 0; i < 720; i++) {
  const seed = Math.imul(i, 2654435761)
  const level = i % 36
  const { puzzle, solution } = buildChart(seed, level)
  assert.deepEqual(puzzle, makePuzzle(seed, level))
  assert.ok(isSolution(puzzle, solution))
  assert.ok(isSolution(puzzle, solution.map((p) => p.slice().reverse())))
  assert.ok(puzzle.pairs.every((pair) => pair.via.length && pair.start !== pair.end))
  assert.equal(new Set([...solution.flat(), ...puzzle.blocked]).size, puzzle.cols * puzzle.rows)
  assert.equal(Object.keys(puzzle).sort().join(), 'blocked,cols,pairs,rows')
  boards.add(JSON.stringify(puzzle))
}
check('720 deterministic charts have full solutions in either direction and no answer in their public data', boards.size === 720)
const example: TideglassPuzzle = {
  cols: 3, rows: 3, blocked: [8],
  pairs: [{ start: 0, end: 2, via: [1] }, { start: 3, end: 5, via: [7] }],
}
const good = [[0, 1, 2], [3, 6, 7, 4, 5]]
check('Odd-row offset geometry has six neighbors inside the field', neighbors(4, 3, 3).sort().join() === '1,2,3,5,7,8')
check('An exact chart is accepted', isSolution(example, good))
const corrupt: [string, unknown][] = [
  ['Missing chart', null], ['Object submission', {}], ['Excess route', [...good, []]], ['Missing route', good.slice(1)],
  ['No route cells', [[], good[1]]], ['Invalid origin', [[1, 0, 2], good[1]]], ['Reused glass', [good[0], [3, 6, 7, 4, 1, 5]]],
  ['Skipped lens', [good[0], [3, 4, 5]]], ['Wrong lens', [[0, 3, 4, 2], [3, 6, 7, 4, 5]]],
  ['Incomplete coverage', [good[0], [3, 7, 4, 5]]], ['Jump', [good[0], [3, 7, 6, 4, 5]]],
  ['Blocked reef', [good[0], [3, 6, 7, 8, 4, 5]]], ['String index', [[0, '1', 2], good[1]]],
  ['Non-finite index', [[0, NaN, 2], good[1]]], ['Fractional index', [[0, 1.1, 2], good[1]]],
  ['Out of range', [[0, 9, 2], good[1]]], ['Repeated cell', [[0, 1, 1, 2], good[1]]],
  ['Invalid negative index', [[0, -1, 2], good[1]]], ['Oversized route', [Array(9999).fill(0), good[1]]],
]
for (const [caseName, input] of corrupt) check(caseName + ' rejected', !isSolution(example, input))
check('A complete chart with lenses exchanged is rejected', !isSolution({ ...example, pairs: [
  { start: 0, end: 2, via: [7] }, { start: 3, end: 5, via: [1] },
] }, good))
check('An empty countdown cannot be solved', !isSolution({ cols: 0, rows: 0, pairs: [], blocked: [] }, []))
for (let index = 0; index < 36; index++) {
  const { puzzle, solution } = buildChart(VOYAGE_SEED, index)
  const touch = new TideglassEngine(VOYAGE_SEED, index)
  const mouse = new TideglassEngine(1, 0, puzzle)
  const surface = layout(puzzle, 340)
  for (const path of solution) {
    for (const id of path) {
      const { x, y } = surface.xy[id]
      assert.equal(surface.find(x, y, false), id)
      touch.update(1 / 60, { cell: id })
    }
    const backwards = path.slice().reverse()
    mouse.begin(backwards[0])
    for (const id of backwards.slice(1)) mouse.drag(id)
    assert.ok(mouse.commit())
  }
  assert.ok(touch.solved && mouse.solved)
  assert.equal(touch.moves, puzzle.pairs.length)
  assert.equal(mouse.moves, touch.moves)
  assert.equal(mouse.linked, puzzle.pairs.length)
  assert.ok(touch.undo() && !touch.solved)
  mouse.clear()
  assert.ok(!mouse.solved && mouse.undo() && mouse.solved)
}
check('All 36 voyage charts solve through tap and reverse drag with equal scoring, clear and undo', true)
const practice = new TideglassEngine(3, 0, example)
practice.begin(0)
check('Dragging cannot jump across the chart', practice.drag(2) === 'far')
practice.drag(1)
check('Dragging back erases just the last step', practice.drag(0) === 'back' && practice.lit === 1)
practice.cancel()
check('Cancelled drawing restores all previous cells without changing moves', practice.lit === 0 && !practice.canUndo && !practice.moves)
practice.begin(3)
practice.drag(4)
check('An attempted shortcut cannot close a pair without its lens', practice.drag(5) === 'lens')
check('A strand cannot steal another lens', practice.drag(1) === 'occupied')
check('A reef blocks a drag', practice.drag(8) === 'reef')
practice.commit()
practice.begin(0)
practice.drag(1)
check('One strand cannot cross another', practice.drag(4) === 'occupied')
practice.drag(2)
practice.commit()
check('A second gesture can resume a strand midway', practice.begin(4) === 'back' && practice.active === 1)
practice.cancel()
check('Cancelling edits keeps completed routes', practice.linked === 1)
const result = { mode: 'Voyage' as const, level: 0, charts: 1, moves: 3, links: 3, hints: 0, seconds: 12, day: '2026-10-01' }
check('Three mastery tiers distinguish unassisted, retraced and guided clears', rating(result) === 3 &&
  rating({ ...result, moves: 7 }) === 2 && rating({ ...result, hints: 1 }) === 1)
saveRun('a', result)
saveRun('a', { ...result, hints: 1, seconds: 44 })
saveRun('a', { ...result, mode: 'Sprint', charts: 5 })
saveRun('a', { ...result, mode: 'Daily' })
saveRun('a', { ...result, mode: 'Daily' })
saveTideglass('a', { id: 'm1', charts: 4, won: true })
saveTideglass('a', { id: 'm1', charts: 4, won: true })
const log = readLog('a')
check('Replaying a chart preserves best rank and time', log.stars[0] === 3 && log.times[0] === 12)
check('Daily results count once for the UTC day', log.daily === 1 && log.dailyTime === 12)
check('Sprint record and duel scores are independent and receipts idempotent', log.sprint === 5 && log.duels === 4 && log.wins === 1)
check('Guest progress is isolated and can fall back to memory', tideglassProgress('b').every(x => !x.value))
console.log(`${passed} passed, 0 failed`)
