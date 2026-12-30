import type { TideglassPuzzle } from '@derasarium/shared'
import { chartCells } from './rules'

export const SIGILS = ['Sun', 'Wave', 'Rose', 'Moon', 'Leaf', 'Star', 'Shell', 'Kite']
export const LIGHTS = ['#ffb33e', '#35e8f5', '#ff587a', '#ab93ff', '#7dec82', '#549bff', '#ff88dd', '#fcf1ab']
export const TAU = Math.PI * 2
export type Point = { x: number; y: number }

export function layout(puzzle: TideglassPuzzle, size: number) {
  const { cols, rows } = puzzle
  const r = (cols - 1) / 2
  const step = size * 0.748 / cols
  const cells = chartCells(r)
  const xy = Array.from({ length: cols * rows }, (_, cell) => {
    const row = Math.floor(cell / cols), col = cell % cols
    return {
      x: size * 0.5 + (col + (row & 1) * 0.5 - r - (r & 1) * 0.5) * step,
      y: size * 0.498 + (row - r) * step * 0.86602540378,
    }
  })

  function find(x: number, y: number, dragging: boolean) {
    let best = -1
    let distance = (step * (dragging ? 0.438 : 0.575)) ** 2
    for (const cell of cells) {
      const d = (x - xy[cell].x) ** 2 + (y - xy[cell].y) ** 2
      if (d < distance) {
        best = cell
        distance = d
      }
    }
    return best
  }
  return { cells, xy, step, find }
}
