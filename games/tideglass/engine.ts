import type { TideglassPuzzle } from '@derasarium/shared'
import { makePuzzle, isSolution, neighbors } from './rules'
import { drawChart } from './canvas'

type Stroke = { paths: number[][]; active: number }
export type Step = 'start' | 'extend' | 'back' | 'link' | 'lens' | 'occupied' | 'reef' | 'far' | 'idle'

/** Input state is the same for pointer, keyboard, practice and both duel seats.
 * Partial routes can be edited from any tile. Only a complete, legal chart can
 * cross the transport boundary. */
export class TideglassEngine {
  readonly puzzle: TideglassPuzzle
  readonly owners: number[]
  readonly available: number
  readonly adj: number[][]
  paths: number[][] = []
  active = -1
  moves = 0
  hints = 0
  elapsed = 0
  private width = 1280
  private height = 720
  private history: Stroke[] = []
  private before?: Stroke

  constructor(seed: number, index = 0, puzzle?: TideglassPuzzle) {
    this.puzzle = puzzle ?? makePuzzle(seed, index)
    const { cols, rows, blocked, pairs } = this.puzzle
    this.available = cols * rows - blocked.length
    this.owners = Array<number>(cols * rows).fill(-1)
    this.adj = this.owners.map((_, id) => neighbors(id, cols, rows))
    for (const cell of blocked) this.owners[cell] = -2
    pairs.forEach(({ start, end, via }, i) => {
      for (const cell of [start, end, ...via]) this.owners[cell] = i
    })
    this.reset()
  }

  resize(width: number, height: number) {
    this.width = width
    this.height = height
  }
  reset() {
    this.paths = this.puzzle.pairs.map(() => [])
    this.active = -1
    this.history = []
    this.moves = this.elapsed = this.hints = 0
    this.before = undefined
  }
  get linked() {
    return this.paths.filter((_, i) => this.complete(i)).length
  }
  get lit() {
    return this.paths.reduce((n, line) => n + line.length, 0)
  }
  get solved() {
    return this.lit === this.available && isSolution(this.puzzle, this.paths)
  }
  get canUndo() {
    return this.history.length > 0
  }
  get drawing() {
    return !!this.before
  }
  complete(i: number) {
    const p = this.paths[i]
    return p.length > 1 && this.terminal(i, p[p.length - 1])
  }
  terminal(i: number, cell: number) {
    const pair = this.puzzle.pairs[i]
    return pair && (pair.start === cell || pair.end === cell)
  }
  private snapshot(): Stroke {
    return { paths: this.paths.map(p => [...p]), active: this.active }
  }
  private restore(state: Stroke) {
    this.paths = state.paths
    this.active = state.active
  }

  // A tap can extend the last incomplete route. Touching a beacon starts a
  // fresh one, and touching a strand trims it back for a precise correction.
  begin(cell: number): Step {
    if (this.before || (this.owners[cell] ?? -2) === -2) return 'reef'
    this.before = this.snapshot()
    const owner = this.owners[cell]
    if (this.active !== -1 && (owner < 0 || owner === this.active)) {
      const result = this.drag(cell)
      if (result !== 'far' && result !== 'occupied') return result
    }
    if (owner >= 0 && this.terminal(owner, cell)) {
      this.active = owner
      this.paths[owner] = [cell]
      return 'start'
    }
    const line = this.paths.findIndex(p => p.includes(cell))
    if (line !== -1) {
      this.active = line
      this.paths[line] = this.paths[line].slice(0, this.paths[line].indexOf(cell) + 1)
      return 'back'
    }
    return 'idle'
  }

  drag(cell: number): Step {
    const i = this.active
    if (!this.before || i < 0) return 'idle'
    const line = this.paths[i]
    const last = line[line.length - 1]
    if (last === cell) return 'idle'
    const owner = this.owners[cell] ?? -2
    if (owner === -2) return 'reef'
    if (!this.adj[last].includes(cell)) return 'far'
    const seen = line.indexOf(cell)
    if (seen >= 0) {
      line.length = seen + 1
      return 'back'
    }
    if (this.complete(i)) return 'idle'
    if ((owner >= 0 && owner !== i) || this.paths.some(p => p.includes(cell))) return 'occupied'
    const finish = this.terminal(i, cell)
    if (finish && this.puzzle.pairs[i].via.some(id => !line.includes(id))) return 'lens'
    line.push(cell)
    return finish ? 'link' : 'extend'
  }

  commit() {
    if (!this.before) return false
    const previous = this.before
    this.before = undefined
    if (this.active >= 0 && this.complete(this.active)) this.active = -1
    if (previous.paths.every((line, i) => line.join() === this.paths[i].join())) return false
    this.history.push(previous)
    if (this.history.length > 100) this.history.shift()
    // A sequence of taps extending one line counts the same as one drag.
    if (previous.paths.some((line, i) => {
      const now = this.paths[i]
      return (!line.length && now.length) || line.some((id, n) => id !== now[n])
    })) this.moves++
    return true
  }
  cancel() {
    if (this.before) this.restore(this.before)
    this.before = undefined
  }
  undo() {
    this.cancel()
    const previous = this.history.pop()
    if (!previous) return false
    this.restore(previous)
    this.moves++
    return true
  }
  clear() {
    this.cancel()
    this.before = this.snapshot()
    this.paths = this.paths.map(() => [])
    this.active = -1
    this.commit()
  }
  update(seconds: number, input?: { cell?: number }) {
    this.elapsed += seconds
    if (input?.cell !== undefined) {
      this.begin(input.cell)
      this.commit()
    }
  }
  render(ctx: CanvasRenderingContext2D) {
    const size = Math.min(this.width, this.height)
    ctx.clearRect(0, 0, this.width, this.height)
    ctx.save()
    ctx.transform(1, 0, 0, 1, (this.width - size) / 2, (this.height - size) / 2)
    drawChart(ctx, this, size, this.elapsed)
    ctx.restore()
  }
}
