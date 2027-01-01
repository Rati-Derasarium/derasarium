import { ARENA } from './combat'
import type { Point, SkyState } from './types'
import type { View } from './view'

// Display the actual flight limits. The outer band starts just beyond the
// furthest reachable center so a fighter can straddle a boundary.
export function drawBounds(c: CanvasRenderingContext2D, v: View) {
  const outer = { x: ARENA.x + 1.06, y: ARENA.y + 1.06 }
  const edge = v.at(outer)
  const opposite = v.at({ x: -outer.x, y: -outer.y })
  c.save()
  c.lineWidth = 2.5
  for (const [x, y, angle] of [
    [edge.x, 0, 0],
    [opposite.x, v.h, Math.PI],
    [0, edge.y, -Math.PI / 2],
    [v.w, opposite.y, Math.PI / 2],
  ]) {
    if (x < -2 || x > v.w + 2 || y < -2 || y > v.h + 2) continue
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    const n = Math.max(v.w, v.h)
    const g = c.createLinearGradient(0, 0, v.scale * 2, 0)
    g.addColorStop(0, '#159acf28')
    g.addColorStop(1, '#042c5c88')
    c.fillStyle = g
    c.fillRect(0, 0, n, n)
    c.strokeStyle = '#edffffba'
    c.setLineDash([5, 9])
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(0, n)
    c.stroke()
    c.restore()
  }
  c.restore()
}

export function drawMap(c: CanvasRenderingContext2D, v: View, state: SkyState) {
  const portrait = v.h > v.w
  const compact = v.w < 885 || v.h < 495
  const width = compact ? 82 : 112
  const unit = width / (2 * ARENA.x)
  const height = ARENA.y * unit * 2
  const left = portrait ? v.w - width - 14 : compact ? (v.w - width) / 2 : v.w - width - 82
  const top = portrait ? 73 : compact ? v.h - height - 18 : 14
  c.save()
  c.translate(left + width / 2, top + height / 2)
  c.beginPath()
  c.roundRect(-width / 2 - 5, -height / 2 - 5, width + 10, height + 10, 10)
  c.fillStyle = '#051f3ccc'
  c.strokeStyle = '#e0ffff99'
  c.lineWidth = 1.5
  c.fill()
  c.stroke()
  c.save()
  c.beginPath()
  c.rect(-width / 2, -height / 2, width, height)
  c.clip()
  const x = (v.x - v.w / (2 * v.scale)) * unit
  const y = (-v.y - v.h / (2 * v.scale)) * unit
  const w = (v.w / v.scale) * unit
  const h = (v.h / v.scale) * unit
  c.fillStyle = '#b2e7ff33'
  c.fillRect(x, y, w, h)
  c.strokeStyle = '#c1f0ff91'
  c.lineWidth = 1
  c.strokeRect(x, y, w, h)
  c.restore()
  function marker(p: Point, color: string, r: number) {
    c.beginPath()
    c.arc(p.x * unit, -p.y * unit, r, 0, Math.PI * 2)
    c.strokeStyle = '#08233d'
    c.lineWidth = 2
    c.stroke()
    c.fillStyle = color
    c.fill()
  }
  for (const f of state.enemies) if (f.hp > 0) marker(f, '#ff704a', 3)
  if (state.warp) marker(state.warp, '#45dfff', 3.3)
  marker(state.player, '#57ffb3', 3.6)
  c.restore()
}
