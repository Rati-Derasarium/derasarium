import { ENERGY_CHARGE, ENERGY_WIDTH, ENERGY_HEIGHT, ENERGY_BURST_TICKS, type EnergyBurst, type EnergyFighter, type EnergyState } from '@derasarium/shared'
import { shape, oval, glow, scenery } from './scene'
type C = CanvasRenderingContext2D
const ink = '#050b19',
  white = '#fffff1'
const colors = [
  ['#47ffcf', '#0aab99', '#034664', '#b5ffef'],
  ['#ff8a34', '#ef4425', '#862133', '#fff0a0'],
  ['#8ee6ff', '#3592ff', '#223479', '#ebfdff'],
]
function orb(c: C, x: number, y: number, r: number, color: string, t: number) {
  c.save()
  c.translate(x, y)
  glow(c, 0, 0, r * 3.7, color + 'd0')
  c.rotate(t * 0.082)
  for (let j = 0; j < 3; j++) {
    c.rotate(2.09)
    c.beginPath()
    c.arc(0, 0, r * 1.28, 0, 1.55)
    c.lineWidth = r * 0.09
    c.strokeStyle = white
    c.stroke()
    c.beginPath()
    c.moveTo(r * 1.15, 0)
    c.lineTo(r * 1.55, r * 0.2)
    c.lineTo(r * 1.33, r * 0.39)
    c.lineTo(r * 1.6, r * 0.55)
    c.strokeStyle = color
    c.stroke()
  }
  oval(c, 0, 0, r, r, color)
  oval(c, 0, 0, r * 0.75, r * 0.75, white)
  c.restore()
}
// Articulated paper armour, drawn back to front around the fighter's chest.
export function fighter(c: C, f: EnergyFighter, palette: number, face: number, t: number, scale = 1) {
  const [light, mid, dark, trim] = colors[palette]
  const hit = f.hit > 8
  const plate = hit ? '#fffcea' : '#1c2b42'
  const edge = hit ? white : '#506078'
  const core = hit ? white : ink
  const float = Math.sin(t * 0.074 + palette)
  const speed = Math.min(1, Math.hypot(f.vx, f.vy) * 0.14)
  const swing = f.strike ? Math.sin(Math.min(1, f.strike / (f.kicking ? 16 : 11)) * Math.PI) : 0
  const thrust = (f.kicking ? 0 : swing * 46) + (f.cast ? 20 : 0)
  const kick = f.kicking ? swing : 0
  const angle = Math.atan2(f.aimY, Math.abs(f.aimX))
  c.save()
  c.translate(f.x, f.y + (speed ? 1 : 4) * float)
  c.scale(face * scale, scale)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (f.phase) c.globalAlpha *= 0.68
  glow(c, 0, 0, 106 + 18 * float, light + (f.meter === 100 ? 'f0' : '7a'))
  if (f.charge || f.meter === 100) {
    for (let j = 0; j < 14; j++) {
      const a = j * 2.4 + t * 0.03
      const rad = 60 + 12 * Math.sin(a * 9 + t * 0.07)
      c.save()
      c.rotate(a)
      shape(c, light + 'bc', `M${rad} 0l-5 9 -1 -13 5 1 -3 -23Z`)
      c.restore()
    }
  }
  c.rotate(f.hit ? -0.34 : f.strike ? angle + kick * -0.25 : f.vx * face * 0.015 + 0.07 + thrust * 0.003)
  // split silk streamers
  for (let j = 0; j < 2; j++) {
    const wave = 9 * Math.sin(t * 0.12 + j * 1.8)
    c.save()
    c.translate(-6, -28)
    c.rotate((j ? 0.05 : 0.28) - f.vy * 0.04 * face)
    shape(
      c,
      j ? mid : light,
      `M5 -4Q-26 ${-26 + wave} -63 -10T${-140 - speed * 12} ${wave - 14}L-113 ${wave + 2}L-122 ${wave + 9} Q-92 ${wave + 12} -55 2 Q-28 ${-8 + wave} 2 12Z`,
      dark,
      1.3,
    )
    c.restore()
  }
  function boot(back: boolean) {
    c.save()
    c.translate(back ? -9 : 6, 22)
    c.rotate(back ? 0.72 + speed * 0.51 + kick * 0.65 : 0.12 + float * 0.1 - speed * 0.27 - kick * 0.84)
    if (!back && kick) c.scale(1 + kick * 0.3, 1 + kick * 0.38)
    shape(c, plate, 'M-13 -4L7 -5L22 23L19 33L8 36L-8 22Z', core, 5)
    shape(c, edge, 'M1 -1L12 5L22 23L15 20Z')
    c.translate(13, 26)
    c.rotate(back ? 0.62 : 0.94 + speed * 0.18 - kick * 1.38)
    shape(c, core, 'M-10 -3L11 -4L9 29L24 37L20 44L-9 44L-11 25Z', ink, 4)
    shape(c, dark, 'M-11 5L10 1L8 26L-8 31Z')
    shape(c, light, 'M-10 2L11 -3L10 4L-10 9ZM-9 31L9 25L12 29L-9 35Z')
    shape(c, plate, 'M-13 -4L7 -10L13 -6L7 1L-10 5Z', ink)
    c.restore()
  }
  boot(true)
  boot(false)
  function arm(back: boolean) {
    c.save()
    c.translate(back ? 12 : -14, back ? -17 : -12)
    c.rotate(back ? -0.62 - (f.cast ? 0.14 : 0) : 0.4 - thrust * 0.01 + (f.charge || f.cast ? angle : 0))
    const reach = back ? thrust * 0.6 : thrust
    c.scale(1 + reach / 65, 1)
    shape(c, core, 'M-8 -9L9 -7L19 13L39 6L42 21L14 32L-9 13Z', ink, 4)
    shape(c, plate, 'M12 13L31 4L40 18L17 28L12 24Z', ink, 2)
    shape(c, light, 'M14 13L32 5L36 9L15 17Z')
    shape(c, dark, 'M22 17L33 12L36 19L26 22Z')
    shape(c, trim, 'M31 3L37 2L44 17L38 19Z')
    c.translate(44, 8)
    c.scale(1 / (1 + reach / 65), 1)
    shape(c, plate, 'M-7 -6L-3 -12L10 -11L16 -6L15 3L9 9L-5 9Z', ink, 4)
    shape(c, edge, 'M-3 -11L10 -11L15 -5L1 -6Z')
    shape(c, mid, 'M6 -5L14 -5L13 2L7 5Z')
    c.restore()
  }
  arm(true)
  shape(c, core, 'M-16 -29L17 -27L25 -9L13 16L14 28L-21 30L-19 8L-28 -16Z', ink, 4)
  shape(c, plate, 'M-18 -18L8 -21L22 -12L13 1L2 7L-13 -1Z')
  shape(c, light, 'M-15 -15L5 -8L22 -16L6 0Z')
  shape(c, white, 'M2 -8L10 -9L6 -3Z')
  shape(c, mid, 'M-21 12L16 11L16 21L-22 24L-60 41L-43 19Z', ink, 2)
  shape(c, trim, 'M-21 12L16 11L16 15L-22 18Z')
  shape(c, dark, 'M-18 -34Q4 -28 22 -34L20 -21L4 -16L-23 -23Z', ink, 3)
  shape(c, light, 'M-24 -33L14 -26L22 -33L20 -24L11 -20L-20 -25Z')
  // Visored helmet and swept crown
  c.save()
  c.translate(4, -49)
  c.rotate(-0.12 + (hit ? -0.18 : 0))
  shape(c, core, 'M-23 -8L-13 -22L3 -24L19 -17L25 -5L21 11L12 22L-6 19L-23 5Z', ink, 4)
  shape(c, plate, 'M-22 -8L-13 -21L4 -24L19 -16L24 -6L6 -9L-10 -5L-14 8L-24 1Z')
  shape(c, edge, 'M-17 -15L-4 -25L8 -23L18 -16L2 -20Z')
  shape(
    c,
    light,
    palette === 1 ? 'M-18 -9L-24 -43L-1 -18L15 -12L29 -31L23 -4L7 0Z' : 'M-16 -10L-43 -33L-12 -23L12 -10L26 -8L7 -3Z',
    ink,
    2,
  )
  shape(c, trim, 'M-16 -10L6 -5L24 -8L22 -1L7 5Z')
  shape(c, white, 'M-3 -6L12 -3L20 -5L8 0Z')
  shape(c, dark, 'M-9 3L8 10L22 4L16 16L8 20L-7 13Z')
  shape(c, mid, 'M6 9L22 4L16 13L10 15Z')
  oval(c, -16, -1, 7, 8, core)
  oval(c, -16, -1, 4, 5, light)
  c.restore()
  arm(false)
  shape(c, dark, 'M-35 -10L-24 -24L-10 -22L-2 -12L-10 -1L-29 1Z', ink, 3)
  shape(c, light, 'M-35 -10L-24 -24L-10 -22L-5 -16L-24 -17Z')
  shape(c, trim, 'M-30 -6L-17 -10L-14 -7L-25 -3Z')
  if (f.charge) {
    c.save()
    c.rotate(angle)
    orb(c, 57, -16, 10 + f.charge * 0.58, f.charge >= ENERGY_CHARGE ? trim : light, t)
    c.restore()
  }
  if (kick) {
    c.globalAlpha *= kick
    glow(c, 109, 9, 78, light)
    shape(c, white, 'M54 48Q120 33 125 -38L138 -26Q126 35 54 48Z')
    shape(c, light, 'M74 60Q135 38 138 -18L144 -3Q131 43 74 60Z')
  } else if (f.strike) {
    shape(c, white, 'M50 -12L98 1L121 -9L109 7L134 15L106 18L114 32L88 20L52 28L70 14Z')
    glow(c, 95, 11, 55, light)
  }
  c.restore()
}
type Aim = { x: number; y: number }

function sight(c: C, f: EnergyFighter, tint: string, aim: Aim, compact: boolean) {
  const radius = compact ? 32 : 21
  c.save()
  c.translate(f.x, f.y)
  c.rotate(Math.atan2(aim.y, aim.x))
  c.lineCap = 'round'
  // A fixed bearing stays legible even when the target moves through it.
  for (const outline of [true, false]) {
    c.lineWidth = (outline ? 9 : 4) * (compact ? 1.5 : 1)
    c.strokeStyle = outline ? '#031326d9' : tint
    c.beginPath()
    c.moveTo(105, 0)
    c.lineTo(140, 0)
    c.moveTo(163, 0)
    c.lineTo(175, 0)
    for (let j = 0; j < 4; j++) {
      const a = Math.PI * j / 2
      c.moveTo(235 + Math.cos(a) * radius * 0.64, Math.sin(a) * radius * 0.64)
      c.lineTo(235 + Math.cos(a) * radius * 1.25, Math.sin(a) * radius * 1.25)
    }
    c.stroke()
  }
  oval(c, 235, 0, 6, 6, ink)
  oval(c, 235, 0, 4, 4, white)
  c.restore()
}

function firework(c: C, burst: EnergyBurst, tint: string, reduced: boolean) {
  const age = burst.age / ENERGY_BURST_TICKS
  const radius = burst.radius
  const spread = reduced ? 0.88 : 1 - (1 - age) ** 3
  c.save()
  c.translate(burst.x, burst.y)
  c.globalAlpha = 1 - age * age
  glow(c, 0, 0, radius * 1.18, tint + 'cf')
  c.lineWidth = 3
  c.strokeStyle = tint + 'ac'
  c.beginPath()
  c.arc(0, 0, radius, 0, Math.PI * 2)
  c.stroke()
  c.lineCap = 'round'
  const count = reduced ? 10 : 18 + burst.power * 6
  c.rotate(burst.id * 2.4)
  for (let i = 0; i < count; i++) {
    c.rotate(Math.PI * 2 / count)
    const trail = radius * (0.61 + ((i * 37) % 11) * 0.039)
    const head = trail * (0.2 + 0.8 * spread)
    c.lineWidth = i % 3 ? 4 : 7
    c.strokeStyle = [white, tint, '#ffce52'][i % 3]
    c.beginPath()
    c.moveTo(head * (0.24 + 0.64 * age), 0)
    c.lineTo(head, 0)
    c.stroke()
    if (!reduced && i % 2) oval(c, head + 7, 0, 4.5, 3, white)
  }
  if (!reduced) oval(c, 0, 0, radius * 0.27 * (1 - age), radius * 0.27 * (1 - age), white)
  c.restore()
}

export function painter(canvas: HTMLCanvasElement, arena: number) {
  const c = canvas.getContext('2d', { alpha: false })!
  const bg = scenery(arena)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  return function draw(state: EnergyState, time: number, skin: number, poster = false, seat = 0, aim?: Aim) {
    // The simulation uses fixed world coordinates. Only rasterization follows the screen.
    const width = canvas.clientWidth
    const pixels = Math.min(ENERGY_WIDTH, Math.max(480, Math.round(width * Math.min(2, devicePixelRatio))))
    if (canvas.width !== pixels) {
      canvas.width = pixels
      canvas.height = Math.round(pixels * 9 / 16)
    }
    const t = reduced ? 8 : time
    const [a, b] = state.fighters
    const shake = reduced ? 0 : Math.max(0, Math.max(a.hit, b.hit) - 7)
    c.setTransform(canvas.width / 1280, 0, 0, canvas.height / 720, 0, 0)
    c.save()
    c.translate(shake * Math.sin(t * 4), shake * Math.cos(t * 7))
    const world = poster ? 1280 : ENERGY_WIDTH
    c.drawImage(bg, -16 - (a.x + b.x - world) * 0.008, -10, 1312, 740)
    for (let j = 0; j < 42; j++) {
      const x = (j * 313 + t * (0.2 + (j % 4) * 0.16)) % 1300,
        y = 720 - ((j * 67 + t * 0.44) % 745)
      oval(c, x, y, 1 + (j % 4), 0.7 + (j % 2), '#fff9cfbb')
    }
    if (!poster) c.scale(1280 / ENERGY_WIDTH, 720 / ENERGY_HEIGHT)
    const tint = (owner: number) => colors[owner ? 1 : skin][0]
    for (const i of [0, 1] as const) {
      const original = state.fighters[i]
      const local = !poster && i === seat && !original.strike
      const f = local && aim && (aim.x || aim.y) ? { ...original, aimX: aim.x, aimY: aim.y } : original
      const face = f.aimX < 0 || (f.aimX === 0 && i === 1) ? -1 : 1
      const pal = i ? 1 : skin
      if (f.phase && !reduced) {
        for (let n = 0; n < 3; n++) {
          const k = n / 3
          c.save()
          c.globalAlpha = (n + 1) * 0.084
          fighter(c, { ...f, x: f.origin.x * (1 - k) + f.x * k, y: f.origin.y * (1 - k) + f.y * k, phase: 0 },
            pal, face, t, 1.12)
          c.restore()
        }
      }
      fighter(c, f, pal, face, t, poster ? 1.63 : 1.12)
      if (f.hit && !reduced) {
        for (let n = 0; n < 12; n++) {
          c.save()
          c.translate(f.x, f.y)
          c.rotate(2.4 * n)
          c.translate(42 + (13 - f.hit) * (3 + (n % 5)), 0)
          shape(c, n % 2 ? white : '#ffbf43', `M0 0l${f.hit * 3} 3 -14 3Z`)
          c.restore()
        }
      }
    }
    if (!poster && !state.done) {
      const f = state.fighters[seat]
      const dir = aim && (aim.x || aim.y) ? aim : { x: f.aimX, y: f.aimY }
      sight(c, f, f.meter === 100 ? '#ffda55' : tint(seat), dir, width < 640)
    }
    const anchor = state.fighters[seat].blinkCd ? undefined : state.bolts.reduce<(typeof state.bolts)[number] | undefined>((last, p) => p.owner === seat ? p : last, undefined)
    for (const p of state.bolts) {
      const color = p.power === 3 ? '#ffe357' : tint(p.owner)
      c.save()
      c.translate(p.x, p.y)
      c.rotate(Math.atan2(p.vy, p.vx))
      const r = p.power * 10 + 11
      const trail = c.createLinearGradient(-r * 6, 0, 0, 0)
      trail.addColorStop(0, color + '00')
      trail.addColorStop(1, color)
      c.fillStyle = trail
      c.beginPath()
      c.moveTo(-r * 6, 0)
      c.lineTo(0, -r * 0.95)
      c.lineTo(0, r * 0.95)
      c.fill()
      orb(c, 0, 0, r, color, t)
      if (p === anchor) {
        c.strokeStyle = white
        c.lineWidth = 4
        c.beginPath()
        for (let j = 0; j < 4; j++) {
          const a = j * Math.PI / 2 + t * 0.03
          c.moveTo(Math.cos(a) * (r + 19), Math.sin(a) * (r + 19))
          c.arc(0, 0, r + 19, a, a + 0.85)
        }
        c.stroke()
      }
      c.restore()
    }
    for (const burst of state.bursts) firework(c, burst, burst.power === 3 ? '#ffda55' : tint(burst.owner), reduced)
    c.restore()
  }
}
