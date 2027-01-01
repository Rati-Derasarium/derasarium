import type { Point, SkyState } from './types'

export const limit = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

// All pointers and effects use the same z=0 projection as the illustrated fighters.
export class View {
  w = 1
  h = 1
  scale = 1
  x = 0
  y = 0
  private height = 9
  private center = { x: 0, y: 0 }
  private shake = 0
  private zoom = 0
  readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  at(p: Point) {
    return { x: this.w / 2 + (p.x - this.x) * this.scale, y: this.h / 2 - (p.y - this.y) * this.scale }
  }
  impact(heavy: boolean) {
    if (!this.reduced) {
      this.shake = heavy ? 0.13 : 0.075
      this.zoom = heavy ? 0.075 : 0.036
    }
  }
  track(state: SkyState, dt: number, now: number, snap = false) {
    const p = state.player
    const portrait = this.h > this.w
    const aspect = this.w / this.h
    const living = state.enemies.filter((e) => e.hp > 0)
    const subjects = [p, ...living]
    const xs = subjects.map((f) => f.x),
      ys = subjects.map((f) => f.y)
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.max(...ys),
      bottom = Math.min(...ys)
    const padY = portrait ? 0.48 : this.h < 520 ? 0.48 : 0.35
    const fitY = (top - bottom + 2.7) / (1 - padY)
    const fitX = (right - left + 3.25) / aspect
    const baseline = Math.max(6.85, 6.6 / aspect)
    let target = limit(Math.max(fitX, fitY), baseline, portrait ? 10.6 / aspect : 12.5)
    if (p.action === 'beam') target *= 1.1
    const mix = (speed: number) => (snap ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * speed))
    this.height += (target - this.height) * mix(target > this.height ? 10 : 4.6)
    const halfWidth = this.height * aspect * 0.5
    // Frame close duels together. Follow the pilot across the whole world when
    // separating from a rival, with a little lead room in the flight direction.
    const leadX = limit(p.vx * 0.14, -halfWidth * 0.23, halfWidth * 0.23)
    const leadY = limit(p.vy * 0.12, -this.height * 0.1, this.height * 0.1)
    const mx = p.x + limit((left + right) / 2 - p.x, -halfWidth * 0.46, halfWidth * 0.46) + leadX
    const my = p.y + limit((top + bottom) / 2 - p.y, -this.height * 0.14, this.height * 0.14) + leadY
    this.center.x += (mx - this.center.x) * mix(8)
    this.center.y += (my - this.center.y) * mix(8)
    // The camera can trail a teleport, but the pilot never leaves the safe frame.
    this.center.x = limit(this.center.x, p.x - halfWidth * 0.64, p.x + halfWidth * 0.64)
    this.center.y = limit(this.center.y, p.y - this.height * 0.165, p.y + this.height * 0.165)
    this.shake *= Math.exp(-16 * dt)
    this.zoom *= Math.exp(-11 * dt)
    this.x = this.center.x + Math.sin(now * 135) * this.shake
    this.y = this.center.y - this.height * (portrait ? 0.065 : 0.035) + Math.cos(now * 98) * this.shake
    this.scale = this.h / (this.height * (1 - this.zoom))
  }
}
