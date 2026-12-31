// Distant ink-and-wash layers are painted once per arena. The foreground
// and wandering cinders move independently of the simulation.
type C = CanvasRenderingContext2D
export const arenas = ['Sunspire', 'Jade Falls', 'Moon Gate']
const skies = [
  ['#17294a', '#b85446', '#ffad58', '#ffdf92', '#fff8cd', '#863e3d', '#421e30', '#140f21'],
  ['#04243a', '#087b8a', '#77dacc', '#ffe5a1', '#ffffd3', '#176577', '#123b50', '#091c2d'],
  ['#080e25', '#19376b', '#487db7', '#abdfff', '#edfffd', '#25416e', '#112844', '#060f22'],
]
function random(seed: number) {
  let n = seed
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function shape(c: C, fill: string, d: string, outline?: string, width = 2) {
  const p = new Path2D(d)
  c.fillStyle = fill
  c.fill(p)
  if (outline) {
    c.strokeStyle = outline
    c.lineWidth = width
    c.stroke(p)
  }
}
export function glow(c: C, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + '00')
  c.fillStyle = g
  c.fillRect(x - r, y - r, r * 2, r * 2)
}
export function oval(c: C, x: number, y: number, w: number, h: number, fill: string) {
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
}
function pagoda(c: C, x: number, y: number, k: number, color: string, light: string, floors: number) {
  c.save()
  c.translate(x, y)
  c.scale(k, k)
  for (let i = 0; i < floors; i++) {
    const w = 35 - i * 4
    c.fillStyle = color
    c.fillRect(-w, -28, w * 2, 29)
    c.fillStyle = light
    for (let j = -w + 5; j < w; j += 7) c.fillRect(j, -14, 3, 10)
    shape(
      c,
      color,
      `M${-w - 25} -36 Q${-w - 20} -20 0 -54 Q${w + 20} -20 ${w + 25} -36 Q${w + 19} -12 0 -17 Q${-w - 19} -12 ${-w - 25} -36`,
    )
    c.translate(0, -36)
  }
  shape(c, color, 'M-4 -10L0 -56L4 -10')
  oval(c, 0, -37, 4, 4, color)
  c.restore()
}
export function scenery(arena: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 1920
  canvas.height = 1080
  const c = canvas.getContext('2d')!
  c.scale(1.5, 1.5)
  const [zenith, sky, cloud, horizon, sun, mist, rock, ink] = skies[arena]
  const rng = random(5246 + arena * 47)
  const gradient = c.createLinearGradient(0, 0, 0, 720)
  for (const [i, color] of [zenith, sky, cloud, horizon, mist].entries()) gradient.addColorStop(i / 4, color)
  c.fillStyle = gradient
  c.fillRect(0, 0, 1280, 720)
  const sx = arena === 1 ? 760 : 640,
    sy = arena === 2 ? 265 : 297
  glow(c, sx, sy, 460, sun + '85')
  for (let i = 0; i < 210; i++) oval(c, rng() * 1280, rng() * 301, rng() * 1.4, 1, sun + '78')
  oval(c, sx, sy, 112, 112, sun)
  for (let i = 0; i < 4; i++) {
    c.beginPath()
    c.arc(sx, sy, 122 + i * i * 7, 0, Math.PI * 2)
    c.strokeStyle = sun + '45'
    c.lineWidth = i ? 1 : 3
    c.stroke()
  }
  if (arena === 2) {
    oval(c, sx, sy, 99, 99, zenith)
    glow(c, sx, sy, 108, sky)
  }
  // Wind-cut parallel cloud streaks
  for (let i = 0; i < 80; i++) {
    const x = rng() * 1510 - 160,
      y = rng() * 370 + 52,
      w = 60 + rng() * 330,
      h = 1 + rng() * 14
    c.save()
    c.translate(x, y)
    c.scale(w / 200, h / 10)
    shape(c, (i % 3 === 0 ? sun : sky) + '34', 'M0 7L45 5Q67 -3 92 4L123 5L145 8L200 9L76 10L102 8Z')
    c.restore()
  }
  // Broken ridgelines and atmospheric perspective
  for (let layer = 0; layer < 4; layer++) {
    let d = 'M-10 740'
    const shade = layer < 2 ? mist : rock
    for (let x = -10; x < 1300; x += 5) {
      const y =
        404 +
        layer * 65 -
        45 * Math.sin(x * 0.021 + layer * 7) -
        14 * Math.sin(x * 0.053 + layer * 25) -
        rng() * 11 -
        (70 * Math.abs(x - 640)) / 640
      d += ' L' + x + ' ' + y
      if (rng() < 0.05 && layer > 0)
        pagoda(c, x, y + 9, 0.23 + rng() * 0.27, shade + 'a0', cloud, 1 + Math.floor(rng() * 4))
    }
    shape(c, shade + ['40', '73', '8c', 'ba'][layer], d + ' L1300 740Z')
    const fog = c.createLinearGradient(0, 425 + layer * 45, 0, 575 + layer * 45)
    fog.addColorStop(0, horizon + '00')
    fog.addColorStop(1, horizon + '60')
    c.fillStyle = fog
    c.fillRect(0, 400, 1280, 350)
  }
  function island(x: number, y: number, k: number, near: boolean) {
    const base = near ? ink : rock,
      hi = near ? rock : mist
    c.save()
    c.translate(x, y)
    c.scale(k, k)
    shape(
      c,
      base,
      'M-140 0L-111 -13L-70 -10L-45 -18L0 -14L35 -18L54 -11L92 -12L135 -2L99 32L82 92L63 71L32 122L19 119L2 168L-20 101L-49 123L-88 38L-104 55Z',
    )
    for (let j = 0; j < 21; j++) {
      const px = -108 + j * 11,
        deep = (1 - Math.abs(px) / 140) * (41 + rng() * 101)
      shape(c, hi + (j % 2 ? 'ac' : '64'), `M${px} -6l14 1 -12 ${deep} -5 -14Z`)
      if (j % 6 === 1) shape(c, base, `M${px} -4l8 0 -6 ${deep + 18}Z`)
    }
    if (arena === 1)
      for (let i = 0; i < 13; i++) {
        const x = -60 + rng() * 34
        const water = c.createLinearGradient(0, 0, 0, 300)
        water.addColorStop(0, sun + '99')
        water.addColorStop(1, cloud + '00')
        c.fillStyle = water
        c.fillRect(x, -9, 1 + rng() * 4, 300)
      }
    for (const tx of [-92, 81, 104]) {
      const size = 0.6 + rng() * 0.6
      c.save()
      c.translate(tx, -7)
      c.scale(size, size)
      shape(c, base, 'M-2 2L0 -33L-9 -50L2 -41L11 -64L5 -28L22 -36L5 -21L6 4Z')
      for (let i = 0; i < 16; i++) oval(c, rng() * 52 - 23, -35 - rng() * 26, 7 + rng() * 18, 3 + rng() * 7, base)
      c.restore()
    }
    if (arena === 2) {
      shape(
        c,
        base,
        'M-65 -142Q0 -126 65 -142L60 -129L38 -124L40 -8H25L29 -100H-29L-25 -8H-40L-38 -124L-60 -129ZM-28 -123V-109H28V-123Z',
      )
      c.fillStyle = base
      c.fillRect(-54, -108, 108, 7)
    } else {
      pagoda(c, -18, -13, 1, base, cloud, near ? 4 : 3)
      pagoda(c, 52, -11, 0.52, base, sun, 2)
    }
    for (let i = 0; i < 70; i++) oval(c, 240 * rng() - 120, -9 - rng() * 9, 4 + rng() * 12, rng() * 6, base)
    for (let i = 0; i < 8; i++) {
      const x = rng() * 275 - 140,
        y = 30 + rng() * 125
      shape(c, base, `M${x} ${y}l10 -3 -6 14Z`)
    }
    c.restore()
  }
  island(355, 244, 0.32, false)
  island(1004, 212, 0.24, false)
  island(862, 505, 0.51, false)
  island(1170, 490, 1.22, true)
  island(73, 430, 1.16, true)
  const fade = c.createLinearGradient(0, 0, 0, 720)
  fade.addColorStop(0, '#030c1bce')
  fade.addColorStop(0.23, '#020d1a08')
  fade.addColorStop(0.62, '#040b1807')
  fade.addColorStop(1, '#050b18ee')
  c.fillStyle = fade
  c.fillRect(0, 0, 1280, 720)
  for (let i = 0; i < 24000; i++) {
    c.fillStyle = i % 2 ? '#0511200e' : '#fff2c310'
    c.fillRect(rng() * 1280, rng() * 720, 1 + rng() * 3, 1)
  }
  return canvas
}
