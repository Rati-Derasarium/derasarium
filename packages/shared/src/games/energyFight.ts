// One deterministic simulation for local practice and server-run duels.
// All clocks count simulation ticks. Coordinates use the 1280 x 720 flight area.
export const ENERGY_GAME_ID = 'energy-fight'
export const ENERGY_HZ = 60
export const ENERGY_DURATION_MS = 90_000
export const ENERGY_BLINK = 99
export const ENERGY_CHARGE = 32
export type EnergyInput = { x: number; y: number; fire: boolean; blink: boolean }
export const neutralEnergy = (): EnergyInput => ({ x: 0, y: 0, fire: false, blink: false })
export function isEnergyInput(value: unknown): value is EnergyInput {
  const v = value as EnergyInput
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Number.isFinite(v.x) &&
    Math.abs(v.x) <= 1 &&
    Number.isFinite(v.y) &&
    Math.abs(v.y) <= 1 &&
    typeof v.blink === 'boolean' &&
    typeof v.fire === 'boolean' &&
    Object.keys(v).length === 4
  )
}
type Seat = 0 | 1
export function resetEnergyControls(state: EnergyState, seat: Seat) {
  state.fighters[seat].charge = 0
  state.fighters[seat].blinking = false
}
type Point = { x: number; y: number }
export type EnergyFighter = Point & {
  vx: number
  vy: number
  hp: number
  meter: number
  charge: number
  cool: number
  stun: number
  phase: number
  blinkCd: number
  blinking: boolean
  strike: number
  cast: number
  hit: number
  origin: Point
}
export type EnergyBolt = Point & { owner: Seat; vx: number; vy: number; power: 1 | 2 | 3; id: number }
export type EnergyState = {
  tick: number
  done: boolean
  arena: number
  fighters: [EnergyFighter, EnergyFighter]
  bolts: EnergyBolt[]
}
export type EnergySyncPayload = { matchId: string }
export type EnergyInputPayload = EnergySyncPayload & { seq: number; input: EnergyInput }
export type EnergyStatePayload = EnergySyncPayload & { recovering?: boolean; seq: number; seat: Seat; state: EnergyState }
export type EnergyEndedPayload = EnergyStatePayload & {
  outcome: 'win' | 'loss' | 'tie'
  reason: 'completed' | 'forfeit' | 'disconnect' | 'inactivity'
  winnerId: string | null
}
export type EnergyErrorPayload = EnergySyncPayload & { code: string; message: string }

function spawn(x: number): EnergyFighter {
  return {
    x,
    y: 360,
    vx: 0,
    vy: 0,
    hp: 100,
    meter: 0,
    charge: 0,
    cool: 0,
    stun: 0,
    phase: 0,
    blinkCd: 0,
    blinking: false,
    strike: 0,
    cast: 0,
    hit: 0,
    origin: { x, y: 360 },
  }
}
export function createEnergy(seed: number): EnergyState {
  return { tick: 0, done: false, arena: (seed >>> 0) % 3, fighters: [spawn(300), spawn(980)], bolts: [] }
}
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
function contain(f: EnergyFighter) {
  f.x = clamp(f.x, 78, 1202)
  f.y = clamp(f.y, 139, 593)
}
function vector(a: Point, b: Point) {
  const d = Math.hypot(b.x - a.x, b.y - a.y)
  return d ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d, d } : { x: 1, y: 0, d }
}
function move(f: EnergyFighter, input: EnergyInput, target: Point) {
  for (const k of ['phase', 'stun', 'blinkCd', 'strike', 'cast', 'hit', 'cool'] as const) if (f[k]) f[k]--
  const len = Math.hypot(input.x, input.y)
  const scale = (f.charge ? 3.6 : 6.7) / Math.max(len, 1)
  if (!f.stun) {
    f.vx += (input.x * scale - f.vx) * 0.24
    f.vy += (input.y * scale - f.vy) * 0.24
    if (input.blink && !f.blinking && !f.blinkCd) {
      f.origin = { x: f.x, y: f.y }
      const dir = vector(f, target)
      const dx = len > 0.08 ? input.x / len : dir.x,
        dy = len > 0.08 ? input.y / len : dir.y
      f.x += dx * 276
      f.y += dy * 276
      f.phase = 12
      f.blinkCd = ENERGY_BLINK
      f.vx = dx * 4
      f.vy = dy * 4
    }
  } else {
    f.vx *= 0.82
    f.vy *= 0.82
  }
  f.blinking = input.blink
  f.x += f.vx
  f.y += f.vy
  contain(f)
}
type Impact = { seat: Seat; damage: number; x: number; y: number; force: number }
function attack(s: EnergyState, index: Seat, input: EnergyInput, hits: Impact[]) {
  const f = s.fighters[index],
    enemy = s.fighters[1 - index]
  if (f.stun || f.cool) return
  if (input.fire && f.charge < 54) {
    f.charge++
    return
  }
  if (!f.charge) return
  const power = f.charge < ENERGY_CHARGE ? 1 : f.meter === 100 ? 3 : 2
  f.charge = 0
  const { x, y, d } = vector(f, enemy)
  if (power === 1 && d <= 176) {
    f.cool = 21
    f.strike = 13
    if (!enemy.phase) hits.push({ seat: index, damage: 13, x, y, force: 18 })
  } else {
    if (power === 3) f.meter = 0
    f.cast = 14
    f.cool = power === 1 ? 17 : 30
    const speed = power === 1 ? 14 : power === 2 ? 17 : 21
    s.bolts.push({
      owner: index,
      x: f.x + x * 48,
      y: f.y + y * 48,
      vx: x * speed,
      vy: y * speed,
      power,
      id: s.tick * 2 + index,
    })
    f.vx -= x * power * 2
    f.vy -= y * power * 2
  }
}
export function stepEnergy(s: EnergyState, a: EnergyInput, b: EnergyInput): void {
  if (s.done) return
  const [l, r] = s.fighters
  const old = { x: l.x, y: l.y }
  s.tick++
  move(l, a, r)
  move(r, b, old)
  const dir = vector(l, r)
  if (dir.d < 94 && !l.phase && !r.phase) {
    const push = (94 - dir.d) * 0.5
    l.x -= dir.x * push
    l.y -= dir.y * push
    r.x += dir.x * push
    r.y += dir.y * push
    contain(l)
    contain(r)
  }
  // Both players act before either receives damage, including on the last tick.
  const hits: Impact[] = []
  attack(s, 0, a, hits)
  attack(s, 1, b, hits)
  s.bolts = s.bolts.filter((p) => {
    p.x += p.vx
    p.y += p.vy
    const victim = s.fighters[1 - p.owner]
    if (!victim.phase && Math.hypot(p.x - victim.x, (p.y - victim.y) * 0.79) < 34 + p.power * 11) {
      const speed = Math.hypot(p.vx, p.vy)
      hits.push({
        seat: p.owner,
        damage: p.power === 3 ? 31 : p.power === 2 ? 19 : 7,
        x: p.vx / speed,
        y: p.vy / speed,
        force: 5 * p.power,
      })
      return false
    }
    return p.x >= -60 && p.x <= 1340 && p.y >= -60 && p.y <= 780
  })
  for (const { seat, damage, x, y, force } of hits) {
    const f = s.fighters[1 - seat],
      attacker = s.fighters[seat]
    f.hp = Math.max(0, f.hp - damage)
    f.hit = 13
    f.vx += x * force
    f.vy += y * force
    f.stun = damage >= 13 ? 8 : 3
    if (damage >= 13) f.charge = 0
    f.meter = Math.min(100, f.meter + damage)
    attacker.meter = Math.min(100, attacker.meter + damage * 2)
  }
  s.done = !l.hp || !r.hp || s.tick >= (ENERGY_DURATION_MS * ENERGY_HZ) / 1000
}
