// One deterministic simulation for local practice and server-run duels.
// All clocks count simulation ticks.
export const ENERGY_GAME_ID = 'energy-fight'
export const ENERGY_HZ = 60
export const ENERGY_DURATION_MS = 90_000
export const ENERGY_WIDTH = 1920
export const ENERGY_HEIGHT = 1080
export const ENERGY_BOUNDS = { left: 100, top: 195, right: 1820, bottom: 900 }
export const ENERGY_BLINK = 99
export const ENERGY_CHARGE = 20
export const ENERGY_MAX_CHARGE = 40
export const ENERGY_BURST_TICKS = 18
export const ENERGY_SHOTS = {
  1: { speed: 25, radius: 118, proximity: 74, damage: 11, cool: 14 },
  2: { speed: 28, radius: 160, proximity: 100, damage: 24, cool: 24 },
  3: { speed: 31, radius: 205, proximity: 128, damage: 38, cool: 26 },
} as const
export type EnergyInput = {
  x: number
  y: number
  fire: boolean
  blink: boolean
  aimX?: number
  aimY?: number
  punch?: boolean
  kick?: boolean
}
export const neutralEnergy = (): EnergyInput => ({ x: 0, y: 0, fire: false, blink: false })
const inputKeys = new Set(['x', 'y', 'fire', 'blink', 'aimX', 'aimY', 'punch', 'kick'])
const isAxis = (n?: number) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1
export function isEnergyInput(value: unknown): value is EnergyInput {
  const v = value as EnergyInput
  if (!v || typeof v !== 'object') return false
  const prototype = Object.getPrototypeOf(v)
  if (prototype !== Object.prototype && prototype !== null) return false
  const hasAim = Object.hasOwn(v, 'aimX') || Object.hasOwn(v, 'aimY')
  return (
    Object.keys(v).every((key) => inputKeys.has(key)) &&
    ['x', 'y', 'fire', 'blink'].every((key) => Object.hasOwn(v, key)) &&
    isAxis(v.x) &&
    isAxis(v.y) &&
    typeof v.blink === 'boolean' &&
    typeof v.fire === 'boolean' &&
    (!hasAim || (Object.hasOwn(v, 'aimX') && Object.hasOwn(v, 'aimY') && isAxis(v.aimX) && isAxis(v.aimY))) &&
    (!Object.hasOwn(v, 'punch') || typeof v.punch === 'boolean') &&
    (!Object.hasOwn(v, 'kick') || typeof v.kick === 'boolean')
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
  aimX: number
  aimY: number
  strike: number
  kicking: boolean
  cast: number
  hit: number
  origin: Point
}
export type EnergyBolt = Point & { owner: Seat; vx: number; vy: number; power: 1 | 2 | 3; id: number }
export type EnergyBurst = Pick<EnergyBolt, 'x' | 'y' | 'owner' | 'power' | 'id'> & { radius: number; age: number }
export type EnergyState = {
  tick: number
  done: boolean
  arena: number
  fighters: [EnergyFighter, EnergyFighter]
  bolts: EnergyBolt[]
  bursts: EnergyBurst[]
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

function spawn(x: number, aimX: number): EnergyFighter {
  return {
    x,
    y: 540,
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
    aimX,
    aimY: 0,
    strike: 0,
    kicking: false,
    cast: 0,
    hit: 0,
    origin: { x, y: 540 },
  }
}
export function createEnergy(seed: number): EnergyState {
  return {
    tick: 0,
    done: false,
    arena: (seed >>> 0) % 3,
    fighters: [spawn(450, 1), spawn(1470, -1)],
    bolts: [],
    bursts: [],
  }
}
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
function contain(f: EnergyFighter) {
  f.x = clamp(f.x, ENERGY_BOUNDS.left, ENERGY_BOUNDS.right)
  f.y = clamp(f.y, ENERGY_BOUNDS.top, ENERGY_BOUNDS.bottom)
}
function vector(a: Point, b: Point) {
  const d = Math.hypot(b.x - a.x, b.y - a.y)
  return d ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d, d } : { x: 1, y: 0, d }
}
function move(s: EnergyState, seat: Seat, input: EnergyInput) {
  const f = s.fighters[seat]
  for (const k of ['phase', 'stun', 'blinkCd', 'strike', 'cast', 'hit', 'cool'] as const) if (f[k]) f[k]--
  if (!f.strike) f.kicking = false

  const { aimX = 0, aimY = 0 } = input
  const magnitude = Math.max(Math.abs(aimX), Math.abs(aimY))
  if (magnitude) {
    const x = aimX / magnitude
    const y = aimY / magnitude
    const length = Math.hypot(x, y)
    f.aimX = x / length
    f.aimY = y / length
  }

  const blink = input.blink && !f.blinking && !f.blinkCd && !f.stun
  f.blinking = input.blink
  const len = Math.hypot(input.x, input.y)
  if (blink) {
    f.origin = { x: f.x, y: f.y }
    let shot = s.bolts.length - 1
    while (shot >= 0 && s.bolts[shot].owner !== seat) shot--
    if (shot >= 0) {
      const [bolt] = s.bolts.splice(shot, 1)
      f.x = bolt.x
      f.y = bolt.y
    } else {
      f.x += (len > 0.08 ? input.x / len : f.aimX) * 320
      f.y += (len > 0.08 ? input.y / len : f.aimY) * 320
    }
    f.phase = 11
    f.blinkCd = ENERGY_BLINK
    f.vx = 0
    f.vy = 0
  } else if (!f.stun) {
    const scale = (f.charge ? 9.4 : 16) / Math.max(len, 1)
    f.vx += (input.x * scale - f.vx) * 0.26
    f.vy += (input.y * scale - f.vy) * 0.26
  } else {
    f.vx *= 0.82
    f.vy *= 0.82
  }
  f.x += f.vx
  f.y += f.vy
  contain(f)
}
type Impact = { seat: Seat; damage: number; x: number; y: number; force: number }
function attack(s: EnergyState, index: Seat, input: EnergyInput, hits: Impact[]) {
  const f = s.fighters[index]
  if (f.stun || f.cool) return
  if (input.fire && f.charge < ENERGY_MAX_CHARGE) {
    f.charge++
    return
  }
  const { aimX: x, aimY: y } = f
  if (f.charge) {
    const power = f.charge < ENERGY_CHARGE ? 1 : f.meter === 100 ? 3 : 2
    f.charge = 0
    if (power === 3) f.meter = 0
    f.cast = 14
    const { speed, cool } = ENERGY_SHOTS[power]
    f.cool = cool
    s.bolts.push({
      owner: index,
      x: f.x + x * 39,
      y: f.y + y * 39,
      vx: x * speed,
      vy: y * speed,
      power,
      id: s.tick * 2 + index,
    })
    return
  }

  if (!input.kick && !input.punch) return
  const kick = !!input.kick
  f.strike = kick ? 15 : 10
  f.kicking = kick
  f.cool = kick ? 22 : 12
  const enemy = s.fighters[1 - index]
  const dir = vector(f, enemy)
  if (!enemy.phase && dir.d <= (kick ? 164 : 116) && (!dir.d || dir.x * x + dir.y * y >= 0.48)) {
    hits.push({ seat: index, damage: kick ? 19 : 13, x, y, force: kick ? 21 : 13 })
  }
}
function advanceBolts(s: EnergyState, previous: [Point, Point], hits: Impact[]) {
  s.bolts = s.bolts.filter((bolt) => {
    const priorTarget = previous[1 - bolt.owner]
    const wasAhead = (priorTarget.x - bolt.x) * bolt.vx + (priorTarget.y - bolt.y) * bolt.vy >= 0
    bolt.x += bolt.vx
    bolt.y += bolt.vy
    const { owner, power, id } = bolt
    const target = s.fighters[1 - owner]
    const { radius, proximity, damage, speed } = ENERGY_SHOTS[power]
    const x = clamp(bolt.x, 0, ENERGY_WIDTH)
    const y = clamp(bolt.y, 0, ENERGY_HEIGHT)
    const dir = vector({ x, y }, target)
    const hitEdge = x !== bolt.x || y !== bolt.y
    const forward = (target.x - bolt.x) * bolt.vx + (target.y - bolt.y) * bolt.vy
    const directHit = dir.d <= proximity * 0.8
    const nearest = forward <= 0 && dir.d <= radius
    if (!hitEdge && !(wasAhead && (directHit || nearest))) return true

    s.bursts.push({ x, y, owner, power, id, radius, age: 0 })
    if (!target.phase && dir.d <= radius) {
      hits.push({
        seat: owner,
        damage: directHit ? damage : Math.ceil(damage * (1 - dir.d / (radius * 1.9))),
        x: dir.d ? dir.x : bolt.vx / speed,
        y: dir.d ? dir.y : bolt.vy / speed,
        force: 7 * power,
      })
    }
    return false
  })
}
export function stepEnergy(s: EnergyState, a: EnergyInput, b: EnergyInput): void {
  if (s.done) return
  const [l, r] = s.fighters
  const previous: [Point, Point] = [{ x: l.x, y: l.y }, { x: r.x, y: r.y }]
  s.tick++
  move(s, 0, a)
  move(s, 1, b)
  const dir = vector(l, r)
  if (dir.d < 85 && !l.phase && !r.phase) {
    const push = (85 - dir.d) * 0.5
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
  s.bursts = s.bursts.filter((burst) => ++burst.age < ENERGY_BURST_TICKS)
  advanceBolts(s, previous, hits)
  for (const { seat, damage, x, y, force } of hits) {
    const f = s.fighters[1 - seat],
      attacker = s.fighters[seat]
    f.hp = Math.max(0, f.hp - damage)
    f.hit = 13
    f.vx += x * force
    f.vy += y * force
    f.stun = Math.max(f.stun, damage >= 13 ? 8 : 3)
    if (damage >= 13) f.charge = 0
    f.meter = Math.min(100, f.meter + damage)
    attacker.meter = Math.min(100, attacker.meter + damage * 2)
  }
  s.done = !l.hp || !r.hp || s.tick >= (ENERGY_DURATION_MS * ENERGY_HZ) / 1000
}
