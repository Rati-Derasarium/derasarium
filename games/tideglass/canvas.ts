import type { TideglassEngine } from './engine'
import { LIGHTS, TAU, layout, type Point } from './layout'

type Ctx = CanvasRenderingContext2D

function polygon(ctx: Ctx, points: Point[]) {
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
}

function disc(ctx: Ctx, p: Point, radius: number, fill: string) {
  ctx.beginPath()
  ctx.arc(p.x, p.y, radius, 0, TAU)
  ctx.fillStyle = fill
  ctx.fill()
}

function ring(ctx: Ctx, p: Point, radius: number, stroke: string, width: number) {
  ctx.beginPath()
  ctx.arc(p.x, p.y, radius, 0, TAU)
  ctx.lineWidth = width
  ctx.strokeStyle = stroke
  ctx.stroke()
}

function radial(p: Point, radius: number, n: number, phase = 0) {
  const a = phase + n * TAU
  return { x: p.x + radius * Math.cos(a), y: p.y + radius * Math.sin(a) }
}

// Each color has a legible engraving of its own. The same seal is used for
// both beacons and their smaller intermediate lenses.
export function engraving(ctx: Ctx, i: number, center: Point, r: number, ink: string) {
  const { x, y } = center
  const path = (points: Point[], fill = false) => {
    polygon(ctx, points)
    ctx.strokeStyle = ink
    ctx.lineWidth = Math.max(r * 0.15, 1)
    if (fill) {
      ctx.fillStyle = ink
      ctx.fill()
    } else ctx.stroke()
  }
  const around = (n: number, scale = 1) => radial(center, r * scale, n, -TAU / 4)
  const p = (u: number, v: number) => ({ x: x + u * r, y: y + v * r })
  const series = (count: number, f: (n: number) => Point) => Array.from({ length: count }, (_, n) => f(n))
  if (i === 0) {
    ring(ctx, center, r * 0.48, ink, Math.max(1, r * 0.19))
    for (let k = 0; k < 8; k++) path([around(k / 8, 0.74), around(k / 8, 1.04)])
  } else if (i === 1) {
    for (const off of [-0.29, 0.29]) path(series(21, k => p(k / 10 - 1, off - 0.24 * Math.sin(k * TAU / 20))))
  } else if (i === 2) {
    for (let k = 0; k < 5; k++) {
      const petal = around(k / 5, 0.58)
      ring(ctx, petal, 0.35 * r, ink, Math.max(1, r * 0.15))
    }
  } else if (i === 3) {
    path([...series(22, k => around(0.285 + 0.685 * k / 21, 0.97)),
      ...series(23, k => radial(p(0.55, -0.4), r * 0.86, -0.397 - 0.44 * k / 22))], true)
  } else if (i === 4) {
    path([p(-0.5, 0.55), p(-0.7, 0.15), p(-0.59, -0.36), p(-0.31, -0.6), p(0.8, -0.83),
      p(0.69, -0.03), p(0.34, 0.49), p(-0.08, 0.66), p(-0.5, 0.55)])
    path([p(-0.8, 0.86), p(0.3, -0.34)])
  } else if (i === 5) {
    path(series(10, k => around(k / 10, k % 2 ? 0.46 : 1.04)), true)
  } else if (i === 6) {
    path(series(25, k => radial(p(0, 0.12), r * 0.98, -0.5 + k / 48)))
    for (let k = 0; k < 5; k++) path([p((k - 2) * 0.1, 0.73), radial(p(0, 0.12), r * 0.98, -0.5 + k / 8)])
  } else {
    path([p(0, -1), p(0.8, 0), p(0, 1), p(-0.8, 0), p(0, -1)])
    path([p(0, -0.88), p(0, 0.88)])
  }
}

export type PaintOptions = {
  glass?: boolean
  cursor?: number
  guide?: number[]
  spark?: number
}

function hex(ctx: Ctx, p: Point, step: number, stone: boolean, light?: string) {
  const points = Array.from({ length: 6 }, (_, i) => radial(p, step * 0.543, i / 6, TAU / 4))
  polygon(ctx, points)
  ctx.closePath()
  ctx.fillStyle = stone ? '#151d22' : '#113345'
  if (!stone && ctx.createLinearGradient) {
    const blue = light ?? '#4a9db1'
    const g = ctx.createLinearGradient(p.x, p.y - step * 0.6, p.x + step * 0.24, p.y + step * 0.55)
    g.addColorStop(0, blue + 'a0')
    g.addColorStop(0.46, '#112f42')
    g.addColorStop(0.83, '#0d2634')
    g.addColorStop(1, blue + 'ac')
    ctx.fillStyle = g
  }
  ctx.fill()
  ctx.strokeStyle = stone ? '#44392f' : (light || '#96d3e0') + '9c'
  ctx.lineWidth = step * 0.018
  ctx.stroke()
  polygon(ctx, [points[2], points[3], points[4]])
  ctx.strokeStyle = stone ? '#806e5e' : '#e4faff96'
  ctx.stroke()
}

function strand(ctx: Ctx, line: Point[], color: string, width: number, phase: number, guide = false) {
  if (line.length < 2) return
  if (!guide) {
    polygon(ctx, line)
    for (const [size, tint] of [[0.38, color + '30'], [0.225, '#000712af'], [0.18, color], [0.063, '#fffef4dc']] as const) {
      ctx.lineWidth = width * size
      ctx.strokeStyle = tint
      ctx.stroke()
    }
  }
  const count = guide ? 4 : 1
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i]
    for (let s = 0; s < count; s++) {
      const t = ((phase + s) % count) / count
      const a = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }
      disc(ctx, a, width * (guide ? 0.067 : 0.085), guide ? '#001321bd' : color + 'be')
      disc(ctx, a, width * 0.042, guide ? color : '#ffffff')
    }
  }
}

function enamel(ctx: Ctx, p: Point, r: number, i: number, terminal: boolean, on: boolean) {
  const color = LIGHTS[i]
  // Each dial has a deep enamel well beneath a domed optical lens.
  disc(ctx, p, r * 0.79, '#071724')
  if (ctx.createRadialGradient) {
    const g = ctx.createRadialGradient(p.x - r * .17, p.y + r * .35, r * .018, p.x, p.y, r * .8)
    g.addColorStop(0, color + (on ? 'b1' : '4b'))
    g.addColorStop(.5, color + (on ? '72' : '2a'))
    g.addColorStop(.94, color + (on ? '31' : '09'))
    g.addColorStop(1, color + '95')
    ctx.fillStyle = g
    ctx.fill()
    const glow = ctx.createRadialGradient(p.x - .29 * r, p.y - .48 * r, 0, p.x - .27 * r, p.y - .45 * r, .5 * r)
    glow.addColorStop(0, '#f7fff745')
    glow.addColorStop(.62, '#f5fffd19')
    glow.addColorStop(1, '#effaff00')
    ctx.fillStyle = glow
    ctx.fill()
  } else disc(ctx, p, r * 0.78, color + (on ? '66' : '22'))
  ring(ctx, p, r * 0.8, color, r * (terminal ? .074 : .086))
  if (terminal) {
    ring(ctx, p, r * 0.91, color + (on ? 'fc' : '86'), r * 0.032)
  }
  engraving(ctx, i, { x: p.x, y: p.y + .04 * r }, r * (terminal ? .54 : .59), '#00101ad9')
  engraving(ctx, i, p, r * (terminal ? .54 : .59), on ? '#fffdf4' : color)
}

// Each engraving has two sizes and two light states per symbol. Rasterize the
// invariant glass face once at native resolution. Highlights and guidance
// still move independently. A resize replaces the cache for this surface.
const decals = new WeakMap<Ctx, { step: number; cache: Map<number, HTMLCanvasElement> }>()
function face(ctx: Ctx, p: Point, step: number, r: number, i: number, terminal: boolean, on: boolean) {
  if (!ctx.canvas?.ownerDocument || !ctx.drawImage) return enamel(ctx, p, r, i, terminal, on)
  let sheet = decals.get(ctx)
  if (!sheet || sheet.step !== step) {
    sheet = { step, cache: new Map() }
    decals.set(ctx, sheet)
  }
  const key = i * 4 + (terminal ? 2 : 0) + Number(on)
  let img = sheet.cache.get(key)
  if (!img) {
    img = ctx.canvas.ownerDocument.createElement('canvas')
    img.width = img.height = 2 * (Math.ceil(r) + 1)
    const c = img.getContext('2d')
    if (!c) return enamel(ctx, p, r, i, terminal, on)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    enamel(c, { x: img.width / 2, y: img.height / 2 }, r, i, terminal, on)
    sheet.cache.set(key, img)
  }
  ctx.drawImage(img, Math.round(p.x) - img.width / 2, Math.round(p.y) - img.height / 2)
}

export function drawChart(ctx: Ctx, e: TideglassEngine, size: number, time: number, opt: PaintOptions = {}) {
  const { cells, xy, step } = layout(e.puzzle, size)
  const { pairs } = e.puzzle
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const pulse = 0.5 + Math.sin(time * 3.8) * 0.5
  for (const cell of cells) {
    const p = xy[cell], stone = e.owners[cell] === -2
    if (!opt.glass) {
      const i = e.paths.findIndex(line => line.includes(cell))
      hex(ctx, p, step, stone, LIGHTS[i])
    }
    if (stone) {
      for (const sign of [1, -1]) {
        const d = step * 0.102
        polygon(ctx, [{ x: p.x - d, y: p.y + sign * d }, { x: p.x + d, y: p.y - sign * d }])
        ctx.lineWidth = 0.037 * step
        ctx.strokeStyle = '#c1a57b'
        ctx.stroke()
      }
    }
  }
  e.paths.forEach((path, i) => {
    if (!opt.glass) strand(ctx, path.map(id => xy[id]), LIGHTS[i], step, time * 1.75)
    if (path.length && !e.complete(i)) {
      const p = xy[path[path.length - 1]]
      ring(ctx, p, step * (0.25 + pulse * 0.11), LIGHTS[i], step * 0.019)
      disc(ctx, p, step * 0.078, '#fffdf0')
    }
  })
  if (opt.guide?.length) {
    const path = opt.guide
    const ink = LIGHTS[e.owners[path[0]]]
    strand(ctx, path.map(id => xy[id]), ink, step, time * 1.9, true)
    ring(ctx, xy[path[0]], step * (0.42 + pulse * 0.065), '#fff5df', step * 0.021)
  }
  pairs.forEach((pair, i) => {
    const color = LIGHTS[i]
    for (const id of [pair.start, pair.end, ...pair.via]) {
      const p = xy[id]
      const terminal = e.terminal(i, id)
      const r = step * (terminal ? 0.335 : 0.203)
      const on = e.paths[i].includes(id)
      if (!opt.glass) {
        disc(ctx, p, r * 1.15, '#071016')
        ring(ctx, p, r * 1.04, '#d2aa6e', r * 0.11)
      }
      face(ctx, p, step, r, i, terminal, on)
      ctx.beginPath()
      const angle = Math.sin(time * .65 + i * .87) * .08
      ctx.arc(p.x, p.y, .7 * r, 3.56 + angle, 4.41 + angle)
      ctx.lineWidth = Math.max(1, .045 * r)
      ctx.strokeStyle = '#fff9eb94'
      ctx.stroke()
      if (terminal && e.active === i) ring(ctx, p, r * (1.28 + pulse * 0.1), color, .022 * step)
    }
  })
  if (opt.cursor !== undefined && xy[opt.cursor]) {
    ring(ctx, xy[opt.cursor], step * 0.449, '#0a111b', step * 0.062)
    ring(ctx, xy[opt.cursor], step * 0.449, '#fffae5', step * 0.033)
  }
  if (opt.spark !== undefined && opt.spark < 1) {
    ctx.globalAlpha = (1 - opt.spark) ** 2
    ring(ctx, { x: size / 2, y: size / 2 }, size * (0.04 + opt.spark * 0.45), '#ffecac', step * 0.025)
  }
  ctx.restore()
}
