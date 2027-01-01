import { drawBounds, drawMap } from './map'
import type { Point, SkyEvent, SkyState } from './types'
import { limit, type View } from './view'

const tau = Math.PI * 2
const white = '#fff'
const gold = '#ffda4a'
const mint = '#61fff3'
const ink = '#082644'
type Stroke = { event: SkyEvent; duration: number; start: number }

// Draw in CSS pixels so the hit rings, hands and aim line stay registered at any zoom.
export class Sparks {
  private effects: Stroke[] = []
  private c: CanvasRenderingContext2D
  private readonly v: View
  constructor(canvas: HTMLCanvasElement, v: View) {
    this.v = v
    this.c = canvas.getContext('2d')!
  }
  add(e: SkyEvent, t: number) {
    if (e.type === 'hit' || e.type === 'ko' || e.type === 'beam') this.v.impact(e.type !== 'hit')
    if (e.type === 'beam' || e.type === 'fire') return
    const duration = e.type === 'ko' ? 0.58 : e.type === 'blast' ? 0.4 : e.type === 'hit' ? 0.2 : 0.25
    this.effects.push({ event: e, start: t, duration })
  }
  private line(x: number, y: number, u: number, v: number, color: string, width: number) {
    const c = this.c
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  private ring(x: number, y: number, r: number, color: string, width: number, start = 0, span = tau) {
    const c = this.c
    c.beginPath()
    c.arc(x, y, r, start, start + span)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  private orb(p: Point, r: number, enemy: boolean) {
    const c = this.c
    const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.35)
    g.addColorStop(0, white)
    g.addColorStop(0.24, enemy ? '#fffec5' : white)
    g.addColorStop(0.38, enemy ? '#ffb332' : mint)
    g.addColorStop(0.48, enemy ? '#ff4b19' : '#00bbff')
    g.addColorStop(1, enemy ? '#ff470000' : '#18c0ff00')
    c.fillStyle = g
    c.fillRect(p.x - r * 2.4, p.y - r * 2.4, r * 4.8, r * 4.8)
  }
  private flash(e: SkyEvent, q: number) {
    const c = this.c,
      v = this.v,
      p = v.at(e),
      s = v.scale
    const tone = e.owner === 0 ? mint : '#ff943a'
    const end = e.to ? v.at(e.to) : p
    c.save()
    c.globalAlpha = 1 - q * q
    if (e.type === 'blink') {
      if (!v.reduced) {
        for (let k = -3; k <= 3; k++) {
          const a = (p.x - end.x) * (1 - q),
            b = (p.y - end.y) * (1 - q)
          this.line(
            end.x + a,
            end.y + b + s * k * 0.11,
            end.x,
            end.y,
            Math.abs(k) % 2 ? white : '#16cdff',
            s * 0.038,
          )
        }
      }
      for (let k = -4; k <= 4; k++) {
        const x = end.x + k * s * 0.09
        this.line(
          x,
          end.y - s * (0.88 - 0.2 * Math.abs(k) + q),
          x,
          end.y + s * (0.77 - q),
          k % 2 ? mint : ink,
          s * 0.04,
        )
      }
      this.ring(p.x, p.y, s * (0.2 + q), white, s * 0.035)
    } else {
      const blast = e.type === 'blast',
        ko = e.type === 'ko'
      const r = s * (e.radius ?? (ko ? 2.1 : e.type === 'hit' ? 1.02 : 1.5))
      const radius = r * (1 - Math.pow(1 - q, 3))
      const n = v.reduced ? 9 : blast || ko ? 38 : 15
      if (q < 0.65) this.orb(p, r * 0.33 * (1 - q / 0.65), e.owner !== 0)
      for (let k = 0; k < n; k++) {
        const a = k * 2.39996 + e.x
        const x = Math.cos(a),
          y = Math.sin(a)
        const l = radius * (0.6 + 0.4 * Math.sin(k * 43) ** 2)
        const tail = l * (0.25 + 0.72 * q)
        const drop = blast ? q * q * 0.21 * s : 0
        this.line(
          p.x + x * tail,
          p.y + y * tail + drop * 0.5,
          p.x + x * l,
          p.y + y * l + drop,
          k % 3 === 0 ? gold : k % 3 === 1 ? tone : white,
          Math.max(1, s * (1 - q) * (k % 5 ? 0.044 : 0.086)),
        )
      }
      this.ring(p.x, p.y, radius, tone, Math.max(1, s * 0.045 * (1 - q)))
      this.ring(p.x, p.y, radius * 0.89, white, Math.max(1, s * 0.028 * (1 - q)), q * tau, 4.4)
    }
    c.restore()
  }
  draw(state: SkyState, t: number) {
    const v = this.v,
      s = v.scale,
      c = this.c,
      w = v.w,
      h = v.h
    c.clearRect(0, 0, w, h)
    drawBounds(c, v)
    c.lineCap = 'round'
    if (!v.reduced) {
      c.globalAlpha = 0.5
      for (let k = 0; k < 26; k++) {
        const x = ((k * 0.441 + t * ((k % 4) + 1) * 0.03 - v.x * 0.033 + 1) % 1) * w
        const y = ((k * 0.582 + t * 0.018 + v.y * 0.04 + 1) % 1) * h
        this.line(x, y, x + ((k % 7) + 1) * 2, y - 1, white, (k % 3) + 1)
      }
      const speed = Math.hypot(state.player.vx, state.player.vy)
      if (speed > 6) {
        c.globalAlpha = limit((speed - 6) / 30, 0, 0.45)
        for (let i = 0; i < 18; i++) {
          const x = ((i * 0.39 + Math.cos(i) * t + 60) % 1) * w,
            y = ((i * 0.57 + 0.67 + t * Math.sin(i) + 60) % 1) * h
          this.line(x, y, x + state.player.vx * 6, y - state.player.vy * 6, white, 1 + (i % 3))
        }
      }
      c.globalAlpha = 1
    }
    for (const f of [state.player, ...state.enemies]) {
      if (!f.hp) continue
      const p = v.at(f),
        enemy = f.id !== 0,
        angle = Math.atan2(-f.aim.y, f.aim.x)
      if (enemy) {
        if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
          const pos = v.at(state.player)
          c.save()
          c.translate(limit(p.x, 20, w - 20), limit(p.y, 81, h - 114))
          c.rotate(Math.atan2(p.y - pos.y, p.x - pos.x))
          c.beginPath()
          c.moveTo(-6, -8)
          c.lineTo(8, 0)
          c.lineTo(-6, 8)
          c.closePath()
          c.strokeStyle = ink
          c.lineWidth = 4
          c.stroke()
          c.fillStyle = '#ff7754'
          c.fill()
          c.restore()
          continue
        }
        const len = limit(s * 0.96, 29, 95)
        const x = limit(p.x, len * 0.55 + 6, w - len * 0.55 - 6)
        const y = limit(p.y - s * 1.23, h < 480 ? 56 : 76, h - 24)
        this.line(x - len * 0.5, y, x + len * 0.5, y, ink, 8)
        this.line(x - len * 0.5, y, x + len * (f.hp / f.maxHp - 0.5), y, '#ff5432', 4)
        if (f.charge > 0.15) {
          c.fillStyle = '#ff5522'
          c.strokeStyle = white
          c.lineWidth = 4
          c.font = '900 22px Inter, sans-serif'
          c.textAlign = 'center'
          c.strokeText('!', x, y - 8)
          c.fillText('!', x, y - 8)
        }
      }
      if (f.charge) {
        const hand = { x: p.x - (f.aim.x < 0 ? -1 : 1) * 0.32 * s, y: p.y - 0.02 * s }
        const radius = s * (0.085 + f.charge * 0.235) * (1 + 0.065 * Math.sin(31 * t))
        this.orb(hand, radius, enemy)
        for (let k = 0; k < 3; k++) {
          this.ring(
            hand.x,
            hand.y,
            radius * (1.17 + k * 0.24),
            k % 2 ? white : enemy ? gold : mint,
            s * 0.022,
            t * 8 + k * 2.1,
            1.8,
          )
        }
      }
      if (!enemy && f.action !== 'beam' && f.action !== 'fire') {
        c.save()
        c.translate(p.x, p.y)
        c.rotate(angle)
        if (f.charge) {
          const a = s * 0.97,
            b = s * (1.6 + f.charge * 0.87)
          this.line(a, 0, b, 0, ink, s * 0.145)
          this.line(a, 0, b, 0, f.charge === 1 ? gold : white, s * 0.082)
          c.translate(b, 0)
        } else c.translate(1.16 * s, 0)
        c.beginPath()
        c.moveTo(0, -s * 0.125)
        c.lineTo(0.27 * s, 0)
        c.lineTo(0, s * 0.125)
        c.closePath()
        c.lineWidth = Math.max(1.7, s * 0.047)
        c.strokeStyle = ink
        c.stroke()
        c.fillStyle = f.charge ? gold : white
        c.fill()
        c.restore()
      }
    }
    for (const shot of state.shots) {
      const p = v.at(shot)
      const tailX = p.x - shot.vx * s * 0.064,
        tailY = p.y + shot.vy * s * 0.064
      const tail = c.createLinearGradient(p.x, p.y, tailX, tailY)
      tail.addColorStop(0, white)
      tail.addColorStop(0.21, shot.owner ? '#ffb635' : mint)
      tail.addColorStop(1, shot.owner ? '#ff5e2f00' : '#16ceff00')
      c.strokeStyle = tail
      c.lineWidth = s * 0.13
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(tailX, tailY)
      c.stroke()
      this.orb(p, s * (shot.owner ? 0.22 : 0.32), shot.owner !== 0)
    }
    for (const beam of state.beams) {
      const a = v.at(beam.from),
        b = v.at(beam.to),
        angle = Math.atan2(b.y - a.y, b.x - a.x)
      const size = s * (beam.owner ? 0.88 : 1.53) * Math.min(1, beam.life * 8),
        len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < s * 0.32) continue
      c.save()
      c.translate(a.x, a.y)
      c.rotate(angle)
      const start = Math.min(len, s * 0.91)
      const glow = c.createLinearGradient(0, -size, 0, size)
      glow.addColorStop(0, '#ffffff00')
      glow.addColorStop(0.38, beam.owner ? '#ff7e23b3' : '#22e7ffd4')
      glow.addColorStop(0.5, white)
      glow.addColorStop(0.62, beam.owner ? '#ff7e23b3' : '#22e7ffd4')
      glow.addColorStop(1, '#ffffff00')
      c.fillStyle = glow
      c.beginPath()
      c.moveTo(start, 0)
      c.lineTo(Math.min(len, start + size), -size)
      c.lineTo(len, -size)
      c.lineTo(len, size)
      c.lineTo(Math.min(len, start + size), size)
      c.closePath()
      c.fill()
      for (const [k, color] of [
        [0.84, beam.owner ? '#ff5b2260' : '#1390ff66'],
        [0.52, beam.owner ? '#f84212' : '#109afa'],
        [0.37, beam.owner ? gold : mint],
        [0.22, white],
      ] as const)
        this.line(start, 0, len, 0, color, size * k)
      for (let k = 0; k < 2; k++) {
        c.beginPath()
        c.moveTo(start, 0)
        for (let x = start; x < len; x += s * 0.12) {
          const noise = Math.sin(Math.floor(t * 40) + x * 233.7)
          c.lineTo(
            x,
            size * (k === 0 ? 1 : -1) * (0.29 + Math.sin(t * 36 + (x / s) * 5) * 0.115 + noise * 0.09),
          )
        }
        c.strokeStyle = white
        c.lineWidth = size * 0.022
        c.stroke()
      }
      for (let j = 0; j < 18; j++) {
        const distance = start + ((j * 0.617 + t * 3) % 1) * Math.min(len - start, 14 * s)
        const spread = Math.sin(j * 413) * size * 0.75
        this.line(
          distance,
          spread,
          Math.min(distance + size * (0.24 + (j % 3) * 0.33), len),
          spread * 0.77,
          j % 3 ? white : beam.owner ? gold : mint,
          size * (0.013 + (j % 4) * 0.009),
        )
      }
      this.orb({ x: start, y: 0 }, size * 0.32, beam.owner !== 0)
      c.scale(0.32, 1)
      for (let k = 0; k < 3; k++)
        this.ring(
          (start + size * (k * 1.27 + ((t * 3.1) % 1) * 1.27)) / 0.32,
          0,
          size * (0.58 + k * 0.11),
          white,
          size * 0.035,
        )
      c.restore()
    }
    this.effects = this.effects.filter(({ event, start, duration }) => {
      const q = (t - start) / duration
      if (q >= 1) return false
      this.flash(event, q)
      return true
    })
    if (state.warp) {
      const spot = v.at(state.warp)
      const r = limit(s * 0.5, 14, 36)
      const x = limit(spot.x, r + 5, w - r - 5)
      const y = limit(spot.y, r + (h < 500 ? 54 : 70), h - r - (h < 500 ? 84 : 112))
      const a = v.reduced ? 0 : t * 2.8
      c.save()
      c.translate(x, y)
      for (let i = 0; i < 4; i++) {
        const angle = a + (i * tau) / 4
        this.ring(0, 0, r, '#0056b7', 5, angle, 0.83)
        this.ring(0, 0, r, '#bfffff', 2, angle, 0.83)
      }
      if (spot.x !== x || spot.y !== y) {
        c.rotate(Math.atan2(spot.y - y, spot.x - x))
        this.line(-4, -6, 5, 0, '#0065d9', 4)
        this.line(-4, 6, 5, 0, '#0065d9', 4)
      } else {
        this.ring(0, 0, 4, '#0883ed', 3)
        this.ring(0, 0, 2, white, 3)
      }
      c.restore()
    }
    drawMap(c, v, state)
  }
}
