import type { TideglassPuzzle } from '@derasarium/shared'

// Point-up hexes with odd rows offset half a column to the right.
export function neighbors(cell: number, cols: number, rows: number): number[] {
  const r = Math.floor(cell / cols)
  const c = cell % cols
  const out = []
  for (let row = Math.max(0, r - 1); row <= Math.min(rows - 1, r + 1); row++) {
    const first = row === r ? c - 1 : c - 1 + (r & 1)
    const last = row === r ? c + 1 : first + 1
    for (let col = Math.max(0, first); col <= Math.min(cols - 1, last); col++) {
      if (row !== r || col !== c) out.push(row * cols + col)
    }
  }
  return out
}

export function chartCells(radius: number): number[] {
  const cells: number[] = []
  const width = 2 * radius + 1
  for (let row = 0; row < width; row++) {
    const margin = Math.abs(row - radius)
    const start = Math.floor((margin + (radius & 1) - (row & 1)) / 2)
    for (let i = 0; i < width - margin; i++) {
      cells.push(row * width + start + (row % 2 ? width - margin - 1 - i : i))
    }
  }
  return cells
}

type Chart = { puzzle: TideglassPuzzle; solution: number[][] }

// Start with a spanning walk, then join a tip to a nonconsecutive neighbor
// and reverse the intervening segment. This changes the walk without losing
// a single hex. Cutting it into routes guarantees a solution even with reefs.
export function buildChart(seed: number, index: number): Chart {
  let state = seed ^ Math.imul(index + 1, 0x9e3779b1)
  function roll(max: number) {
    let x = (state = (state + 0x6d2b79f5) | 0)
    x = Math.imul(x ^ (x >>> 15), 1 | x)
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x)
    return ((x ^ (x >>> 14)) >>> 0) % max
  }
  const radius = index < 6 ? 2 : index < 20 ? 3 : 4
  const count = radius === 2 ? (index < 3 ? 3 : 4) : radius === 3 ? (index < 12 ? 5 : 6) : (index < 28 ? 7 : 8)
  const reefs = index < 2 ? 0 : Math.min(count - 1, 1 + (index % (radius + 1)))
  const cols = radius * 2 + 1
  const walk = chartCells(radius)
  const all = Array.from({ length: cols * cols }, (_, id) => id)
  const adjacent = all.map(id => neighbors(id, cols, cols).filter(n => walk.includes(n)))
  const outside = all.filter(cell => !walk.includes(cell))
  let bestCost = Infinity
  let solution: number[][] = []
  let blocked: number[] = []
  // Prefer longer sweeps between landmarks to tiny loops. Work is bounded
  // independently of the seed, including for charts generated on the server.
  for (let attempt = 0; attempt < 24; attempt++) {
    for (let turn = 0; turn < (attempt ? 12 : walk.length * 3); turn++) {
      if (roll(2)) walk.reverse()
      const options = adjacent[walk[0]]
      const j = walk.indexOf(options[roll(options.length)])
      for (let a = 0, b = j - 1; a < b; a++, b--) [walk[a], walk[b]] = [walk[b], walk[a]]
    }
    const sizes = Array<number>(count).fill(4)
    for (let left = walk.length - reefs - count * 4; left > 0; left--) sizes[roll(count)]++
    const gaps = Array.from({ length: count - 1 }, (_, n) => n < reefs)
    for (let i = gaps.length - 1; i > 0; i--) {
      const j = roll(i + 1)
      ;[gaps[i], gaps[j]] = [gaps[j], gaps[i]]
    }
    const rocks = [...outside]
    let cursor = 0
    let cost = 0
    const candidate = sizes.map((size, i) => {
      const line = walk.slice(cursor, cursor + size)
      cursor += size
      if (gaps[i]) rocks.push(walk[cursor++])
      if (adjacent[line[0]].includes(line[size - 1])) cost += 20
      for (let k = 0; k < size; k++) {
        for (let j = k + 2; j < size; j++) if (adjacent[line[k]].includes(line[j])) cost++
      }
      return line
    })
    if (cost < bestCost) {
      bestCost = cost
      solution = candidate
      blocked = rocks
    }
  }
  const pairs = solution.map(line => {
    const last = line.length - 1
    const via = last >= 8
      ? [line[Math.round(last / 3)], line[Math.round(last * 2 / 3)]]
      : [line[Math.floor((last + roll(2)) / 2)]]
    return { start: line[0], end: line[last], via }
  })
  return { puzzle: { cols, rows: cols, blocked, pairs }, solution }
}

export function makePuzzle(seed: number, index: number): TideglassPuzzle {
  return buildChart(seed, index).puzzle
}

// The construction walk is only one possible answer. Validate the actual
// submission against public constraints, including alternatives and reversals.
export function isSolution(puzzle: TideglassPuzzle, paths: unknown): paths is number[][] {
  const { cols, rows, pairs, blocked } = puzzle
  const size = cols * rows
  if (!pairs.length || !Array.isArray(paths) || paths.length !== pairs.length) return false
  const used = new Set(blocked)
  for (let i = 0; i < pairs.length; i++) {
    const { start, end, via } = pairs[i]
    const route: unknown = paths[i]
    if (!Array.isArray(route) || route.length < 2 + via.length || route.length > size - used.size) return false
    const a = route[0], b = route[route.length - 1]
    if (!((a === start && b === end) || (a === end && b === start))) return false
    for (let j = 0; j < route.length; j++) {
      const id = route[j]
      if (!Number.isInteger(id) || id < 0 || id >= size || used.has(id)) return false
      if (j > 0 && !neighbors(id, cols, rows).includes(route[j - 1])) return false
      used.add(id)
    }
    if (via.some(cell => !route.includes(cell))) return false
  }
  return used.size === size
}
