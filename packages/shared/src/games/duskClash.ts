// Distances are in arena units, times in simulation ticks. Positive height is above the floor.
export const DUSK_GAME_ID = 'dusk-clash'
export const DUSK_HZ = 60
export const DUSK_DURATION_MS = 90_000
export const DUSK_DODGE = 65
export type DuskInput = {
  x: number
  jump: boolean
  punch: boolean
  kick: boolean
  guard: boolean
  dodge: boolean
  special: boolean
}
export const neutralDusk = (): DuskInput => ({
  x: 0,
  jump: false,
  punch: false,
  kick: false,
  guard: false,
  dodge: false,
  special: false,
})
export function isDuskInput(value: unknown): value is DuskInput {
  const v = value as DuskInput
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === 7 &&
    Number.isFinite(v.x) &&
    Math.abs(v.x) <= 1 &&
    typeof v.jump === 'boolean' &&
    typeof v.punch === 'boolean' &&
    typeof v.kick === 'boolean' &&
    typeof v.guard === 'boolean' &&
    typeof v.dodge === 'boolean' &&
    typeof v.special === 'boolean'
  )
}

export const strikes = {
  punch: { wind: 5, end: 18, reach: 178, damage: 8 },
  kick: { wind: 11, end: 32, reach: 230, damage: 14 },
  finisher: { wind: 8, end: 30, reach: 225, damage: 20 },
  rush: { wind: 12, end: 40, reach: 224, damage: 28 },
} as const
type Strike = keyof typeof strikes
type Seat = 0 | 1
export type DuskFighter = {
  x: number
  y: number
  vx: number
  vy: number
  hp: number
  meter: number
  move: Strike | null
  frame: number
  stun: number
  guard: boolean
  dodge: number
  cool: number
  queued: 'kick' | 'punch' | 'dodge' | 'rush' | null
  buffer: number
  heldJump: boolean
  heldDodge: boolean
  combo: number
  link: number
  hit: number
  blocked: boolean
}
export type DuskState = { tick: number; done: boolean; arena: number; fighters: [DuskFighter, DuskFighter] }
export type DuskSyncPayload = { matchId: string }
export type DuskInputPayload = DuskSyncPayload & { seq: number; input: DuskInput }
export type DuskStatePayload = DuskSyncPayload & { recovering?: boolean; seq: number; seat: Seat; state: DuskState }
export type DuskEndedPayload = DuskStatePayload & {
  outcome: 'win' | 'loss' | 'tie'
  reason: 'completed' | 'forfeit' | 'disconnect' | 'inactivity'
  winnerId: string | null
}
export type DuskErrorPayload = DuskSyncPayload & { code: string; message: string }

function spawn(x: number): DuskFighter {
  return {
    x,
    y: 0,
    vx: 0,
    vy: 0,
    hp: 100,
    meter: 0,
    move: null,
    frame: 0,
    stun: 0,
    guard: false,
    dodge: 0,
    cool: 0,
    queued: null,
    buffer: 0,
    heldJump: false,
    heldDodge: false,
    combo: 0,
    link: 0,
    hit: 0,
    blocked: false,
  }
}
export function createDusk(seed: number): DuskState {
  return { tick: 0, done: false, arena: (seed >>> 0) % 3, fighters: [spawn(424), spawn(856)] }
}
export function resetDuskControls(s: DuskState, seat: Seat) {
  const f = s.fighters[seat]
  f.queued = null
  f.buffer = 0
  f.heldDodge = f.heldJump = f.guard = false
}
function move(f: DuskFighter, input: DuskInput, dir: number) {
  for (const k of ['stun', 'hit', 'cool', 'dodge', 'link'] as const) if (f[k]) f[k]--
  if (!f.link) f.combo = 0
  if (f.move && ++f.frame >= strikes[f.move].end) f.move = null
  // Accept a tap in the last few frames of recovery, including an online tap between snapshots.
  if (f.buffer && !--f.buffer) f.queued = null
  if (input.dodge && !f.heldDodge && !f.cool) {
    f.buffer = 9
    f.queued = 'dodge'
  } else if ((f.move || f.stun || f.dodge) && f.queued !== 'dodge' && (input.kick || input.punch || input.special)) {
    f.buffer = 7
    f.queued = input.special && f.meter === 100 ? 'rush' : input.kick ? 'kick' : input.punch ? 'punch' : null
  }
  f.guard = false
  if (!f.stun && !f.move && !f.dodge) {
    const grounded = !f.y
    const queued = f.queued
    f.queued = null
    if (grounded && queued === 'dodge' && !f.cool) {
      f.dodge = 15
      f.cool = DUSK_DODGE
      f.vx = -dir * 10
    } else if (grounded && input.guard) {
      f.guard = true
      f.vx = 0
    } else {
      if (grounded && input.jump && !f.heldJump) f.vy = 16
      f.vx = input.x * (grounded ? 5.8 : 5)
      if ((input.special || queued === 'rush') && f.meter === 100 && grounded) {
        f.move = 'rush'
        f.meter = 0
      } else if (input.kick || input.punch || queued === 'punch' || queued === 'kick') {
        f.move = f.combo >= 2 ? 'finisher' : input.kick || queued === 'kick' ? 'kick' : 'punch'
      }
      if (f.move) f.frame = 0
    }
  }
  f.heldJump = input.jump
  f.heldDodge = input.dodge
  if (f.move) {
    const wind = strikes[f.move].wind
    if (f.move === 'rush') f.vx = f.frame < wind ? dir * 14 : 0
    else if (!f.y) f.vx = f.frame <= wind ? dir * (f.move === 'finisher' ? 4 : 1.1) : input.x * 3.4
  }
  f.x += f.vx
  if (f.stun || f.dodge) f.vx *= 0.92
  f.y = Math.max(0, f.y + f.vy)
  f.vy = f.y ? f.vy - 0.9 : 0
}
// Only the contact frame can deal damage. Sample both attacks before applying hit stun.
function contact(f: DuskFighter, t: DuskFighter): Strike | null {
  if (!f.move || t.dodge > 3) return null
  const m = strikes[f.move]
  if (f.frame !== m.wind || Math.abs(t.x - f.x) > m.reach || Math.abs(f.y - t.y) > 106) return null
  return f.move
}
function impact(f: DuskFighter, t: DuskFighter, move: Strike, dir: number) {
  const blocked = t.guard
  const damage = blocked ? (move === 'rush' ? 8 : move === 'punch' ? 0 : 2) : strikes[move].damage
  t.blocked = blocked
  t.hit = 13
  t.hp = Math.max(0, t.hp - damage)
  t.vx = dir * (blocked ? 4 : move === 'punch' ? 2 : move === 'kick' ? 5 : 13)
  t.stun = blocked ? 4 : move === 'punch' ? 9 : 15
  t.move = null
  t.combo = t.link = 0
  t.meter = Math.min(100, t.meter + damage)
  if (move !== 'rush') f.meter = Math.min(100, f.meter + damage * 2)
  f.combo = blocked ? 0 : f.combo + 1
  f.link = move === 'finisher' || move === 'rush' ? 21 : 43
}
export function stepDusk(s: DuskState, a: DuskInput, b: DuskInput) {
  if (s.done) return
  const [l, r] = s.fighters
  s.tick++
  move(l, a, 1)
  move(r, b, -1)
  // Bound the pair together to keep the two seats ordered even in a corner.
  l.x = Math.max(90, Math.min(l.x, 1080))
  r.x = Math.max(200, Math.min(r.x, 1190))
  if (r.x - l.x < 110) {
    l.x = (r.x + l.x - 110) / 2
    r.x = l.x + 110
  }
  const left = contact(l, r),
    right = contact(r, l)
  if (left) impact(l, r, left, 1)
  if (right) impact(r, l, right, -1)
  if (left && right) l.combo = r.combo = l.link = r.link = 0
  s.done = !l.hp || !r.hp || s.tick >= (DUSK_HZ * DUSK_DURATION_MS) / 1000
}
