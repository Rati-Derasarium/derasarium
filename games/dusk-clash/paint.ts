import { strikes, type DuskFighter, type DuskState } from '@derasarium/shared'
import { landscape, wind } from './landscape'

type Brush = CanvasRenderingContext2D
type Point = [number, number]
const black = '#0b0e17',
  shadow = '#171b28',
  rim = '#384050'
function fill(c: Brush, color: string, d: string) {
  c.fillStyle = color
  c.fill(new Path2D(d))
}
function ellipse(c: Brush, color: string, x: number, y: number, w: number, h: number) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
  c.fill()
}
// Two equal bones meeting at a knee or elbow. Bend toward the chosen side of the limb.
function joint([x, y]: Point, [u, v]: Point, length: number, bend: number): Point {
  const dx = u - x,
    dy = v - y,
    d = Math.max(0.01, Math.hypot(dx, dy))
  const k = (bend * Math.sqrt(Math.max(0, length * length - (d * d) / 4))) / d
  return [(x + u) / 2 - dy * k, (y + v) / 2 + dx * k]
}
function limb(c: Brush, a: Point, b: Point, leg: boolean, lower: boolean, dye: string, near: boolean) {
  c.save()
  c.translate(...a)
  c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]))
  c.scale(Math.hypot(b[0] - a[0], b[1] - a[1]) / 65, leg ? 1 : 0.65)
  fill(
    c,
    near ? black : shadow,
    lower
      ? 'M-7 -14Q15 -20 28 -14L55 -8L68 -9L68 9L46 8L12 16Q-10 19 -7 -14Z'
      : 'M-9 -17Q4 -26 22 -22L55 -16L59 -19L72 1L64 15L46 16L49 19L13 23Q-13 23 -9 -17Z',
  )
  fill(c, rim, lower ? 'M6 -14L44 -8L19 -8Z' : 'M3 -17L42 -14L20 -8L28 -14Z M35 13L62 4L54 13Z')
  if (lower) {
    fill(c, dye, leg ? 'M45 -10L52 -9L55 9L48 10Z' : 'M20 -17L52 -10L56 9L26 15Z')
    fill(c, '#fcf0c79c', leg ? 'M38 -11L41 -11L46 10L43 11Z' : 'M26 -14L28 -13L40 12L37 13ZM36 -13L39 -12L49 10L46 10Z')
  }
  c.restore()
}
function fighter(c: Brush, f: DuskFighter, seat: number, t: number, poster: boolean, style: number) {
  const dye = seat ? ['#ff5430', '#ffad34', '#fc483d'][style] : '#31edc1'
  const ink = seat ? '#841e21' : '#0a7872'
  const dir = seat ? -1 : 1
  const floor = poster ? 516 : 545
  ellipse(c, '#090b13a8', f.x, floor, poster ? 180 : 134 - f.y * 0.24, 13)
  c.save()
  c.translate(f.x, floor - f.y)
  c.scale(dir * (poster ? 1.49 : 1.06), poster ? 1.49 : 1.06)
  const attack = f.move
  const windup = attack ? strikes[attack].wind : 1
  const stretch = attack ? Math.min(1, (f.frame / windup) ** 2, Math.max(0, 1 - (f.frame - windup - 3) / 10)) : 0
  const high = attack === 'finisher'
  const kick = attack === 'kick' || high ? stretch : 0
  const punch = attack === 'punch' || attack === 'rush' ? stretch : 0
  const recoil = f.hit && !f.blocked ? Math.sin((f.hit / 15) * Math.PI) : 0
  const crouch = f.guard ? 19 : f.dodge ? 28 : 0
  const step =
    !f.y && !attack && !f.stun && !f.dodge && Math.abs(f.vx) > 1 ? Math.sin(t * 0.29) * Math.sign(f.vx) * dir : 0
  const wave = Math.sin(t * 0.09 + seat * 2)
  const lift = Math.min(1, f.y / 64)
  const hip: Point = [-7 + 21 * punch - 9 * kick, -119 + wave * 3 + crouch - 12 * kick + Math.abs(step) * 6]
  const lean = 13 + 26 * punch - 50 * kick - 38 * recoil - (f.dodge ? 36 : 0)
  const shoulder: Point = [hip[0] + lean, hip[1] - 74 + Math.abs(lean) * 0.31]
  if (!f.hp) {
    c.translate(0, -18)
    c.rotate(-1.18)
    c.scale(0.78, 0.65)
  }
  function leg(front: boolean) {
    const foot: Point = front
      ? [68 + step * 26 + kick * 69, -9 - Math.max(0, step) * 20 - kick * (high ? 188 : 151) - lift * 34 * (1 - kick)]
      : [-76 - step * 28 + kick * 50, -9 + Math.min(0, step) * 20 - lift * 57]
    const knee = joint(hip, foot, 74, -1)
    limb(c, hip, knee, true, false, dye, front)
    limb(c, knee, foot, true, true, dye, front)
    c.save()
    c.translate(...foot)
    c.rotate(front ? -kick * 1.1 : lift * 0.7)
    fill(c, black, 'M-10 -11L8 -9Q10 0 26 1L30 7L28 10L-11 10Z')
    fill(c, rim, 'M-11 6H27L30 9H-11Z')
    c.restore()
  }
  function arm(front: boolean) {
    const [sx, sy] = shoulder
    const wrist: Point = f.guard
      ? [sx + (front ? 43 : 32), sy - (front ? 39 : 28)]
      : front
        ? [sx + 73 + 38 * punch - 58 * kick - 30 * recoil, sy - 20 + wave * 5 + 15 * punch + kick * 39]
        : [sx + 42 - 59 * kick - 35 * punch, sy - 34 + wave * 3 + 24 * kick + 50 * punch]
    const start: Point = [sx + (front ? 9 : -12), sy]
    const elbow = joint(start, wrist, 53, 1)
    limb(c, start, elbow, false, false, dye, front)
    limb(c, elbow, wrist, false, true, dye, front)
    c.save()
    c.translate(...wrist)
    c.rotate(-0.4 - 0.65 * Number(f.guard) + 0.5 * punch)
    fill(c, black, 'M-11 -8L-4 -15L9 -13L15 -6L13 5L7 10L-4 11L-11 6Z')
    fill(c, rim, 'M-8 -9L-2 -13L9 -11L4 -6Z')
    fill(c, dye, 'M-9 2L7 8L-4 10Z')
    c.restore()
  }
  if (f.dodge || attack === 'rush') {
    for (let i = 0; i < 12; i++)
      fill(c, dye + '88', `M0 ${-190 + i * 14}l${(f.dodge ? 1 : -1) * (80 + Math.sin(i + t * 0.1) * 70)} 6H0Z`)
  }
  leg(false)
  arm(false)
  leg(true)
  const [sx, sy] = shoulder
  // Moving scarf and twin ribbon tails.
  c.save()
  c.translate(sx, sy - 9)
  for (let i = 0; i < 2; i++) {
    const loose = wave * 16 + i * 20
    fill(
      c,
      i ? ink : dye,
      `M4 -8C-40 -4 -64 ${-48 + loose} -115 ${-28 + loose}Q-146 ${-18 + loose} -179 ${-46 + loose}L-155 ${-20 + loose}L-176 ${-23 + loose}Q-138 ${-4 + loose} -106 ${-15 + loose}C-63 ${-38 + loose} -39 20 4 3Z`,
    )
  }
  c.restore()
  c.save()
  c.translate(...hip)
  c.rotate(Math.atan2(lean, hip[1] - sy))
  c.scale(1, Math.hypot(lean, hip[1] - sy) / 76)
  fill(c, black, 'M-24 11L-20 -27Q-40 -60 -29 -76L-5 -86L19 -83L33 -67L27 -46L18 -23L27 7L-1 17Z')
  fill(c, rim, 'M-27 -72L-14 -78L-18 -68L-11 -38ZM-15 -16L15 -38L2 -20Z')
  fill(c, shadow, 'M-15 -79L18 -43L16 -27L-23 -66ZM-5 -9L26 -59L23 -38Z')
  fill(c, dye, 'M-23 -9L23 -15L22 -6L-21 0Z')
  fill(c, ink, 'M-15 -6L-43 44L-33 43L-6 -8ZM-14 -5L-63 14L-52 20L0 -5Z')
  fill(c, '#ffdb7c', 'M-11 -10L-4 -16L2 -9L-3 -3Z')
  c.restore()
  c.save()
  c.translate(sx + 7, sy - 5)
  c.rotate(0.12 + 0.25 * punch - 0.6 * recoil)
  fill(c, black, 'M-14 2L-13 -13Q-28 -47 1 -52Q22 -53 20 -29L23 -22L19 -20L16 -7L6 -5L6 5Z')
  if (seat) {
    fill(
      c,
      black,
      style === 2
        ? 'M-20 -26L-31 -70L-6 -49L22 -66L19 -35Z'
        : 'M-17 -22L-40 -40L-24 -39L-36 -55L-10 -51L-17 -63L7 -53L19 -58L23 -37Z',
    )
    fill(c, dye, 'M-16 -43L20 -36L20 -31L-10 -37Z')
  } else {
    ellipse(c, black, -16, -54, 12, 11)
    fill(c, dye, 'M-25 -49L-8 -51L-7 -46L-18 -44Z')
    fill(c, rim, 'M-17 -35Q-15 -53 10 -49L-6 -42Z')
  }
  fill(c, dye, 'M-4 -29L21 -31L13 -25L7 -24Z')
  fill(c, rim, 'M-11 -26L21 -19L15 -9L11 -16Z')
  fill(c, ink, 'M-26 -10L7 -3L19 -9L14 8L-20 13Z')
  fill(c, dye, 'M-28 -12L2 -7L18 -11L10 1L-22 -4Z')
  c.restore()
  arm(true)
  if (kick > 0.38 || punch > 0.38) {
    c.globalAlpha = stretch * 0.88
    fill(c, '#fff1bb', kick ? 'M48 0Q184 -81 137 -218Q221 -104 48 0Z' : 'M43 -176L187 -194L125 -181Z')
    fill(c, dye, kick ? 'M61 -3Q181 -61 158 -182Q195 -78 61 -3Z' : 'M92 -168L197 -182L149 -171Z')
  }
  c.restore()
  if (f.hit) {
    c.save()
    c.translate(f.x + dir * 39, floor - 163 - f.y)
    c.globalAlpha = Math.min(1, f.hit / 9)
    for (let j = 0; j < 15; j++) {
      c.rotate(2.41)
      const dist = (14 - f.hit) * (2 + (j % 4))
      fill(
        c,
        f.blocked ? '#aeffff' : j % 2 ? '#fff4c5' : '#ff9a27',
        `M${dist} -3l${12 + ((j * 41) % 53)} 3l-${14 + ((j * 41) % 53)} 4Z`,
      )
    }
    c.restore()
  }
}
export function painter(canvas: HTMLCanvasElement, arena: number) {
  const compact = canvas.clientWidth > 0 && canvas.clientWidth < 760
  const scale = compact ? 0.75 : 1.5
  const paper = landscape(arena, scale)
  canvas.width = paper.width
  canvas.height = paper.height
  const c = canvas.getContext('2d', { willReadFrequently: compact })!
  c.scale(scale, scale)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return (s: DuskState, t: number, poster = false) => {
    c.drawImage(paper, 0, 0, 1280, 720)
    if (!reduced) wind(c, arena, t)
    for (const seat of [0, 1]) fighter(c, s.fighters[seat], seat, reduced && poster ? 0 : t, poster, arena)
  }
}
