import type { PoolClient } from 'pg'
import {
  createDusk,
  createEnergy,
  DUSK_GAME_ID,
  ENERGY_GAME_ID,
  DUSK_DURATION_MS,
  DUSK_HZ,
  ENERGY_DURATION_MS,
  ENERGY_HZ,
  ENERGY_BLINK,
  ENERGY_BOUNDS,
  ENERGY_BURST_TICKS,
  ENERGY_CHARGE,
  ENERGY_HEIGHT,
  ENERGY_MAX_CHARGE,
  ENERGY_SHOTS,
  ENERGY_WIDTH,
  type EnergyFighter,
  type DuskState,
  type EnergyState,
  strikes,
} from '@derasarium/shared'
import type { RealtimeMatchCompletion } from './realtimeDuel'

export type FighterCheckpoint = {
  version: 1 | 2
  gameId: string
  matchId: string
  players: [string, string]
  revision: number
  state: EnergyState | DuskState
  started: boolean
  acted: [boolean, boolean]
  queueReady: [boolean, boolean]
  completion: RealtimeMatchCompletion | null
  noShow: boolean
}

export function isFighterGame(gameId: string) {
  return gameId === ENERGY_GAME_ID || gameId === DUSK_GAME_ID
}
function valid(condition: unknown): asserts condition {
  if (!condition) throw Error('INVALID_FIGHTER_CHECKPOINT')
}
export function initialFighterCheckpoint(
  gameId: string,
  matchId: string,
  seed: number,
  p1: string,
  p2: string,
): FighterCheckpoint {
  valid(isFighterGame(gameId) && p1 !== p2)
  return {
    version: gameId === ENERGY_GAME_ID ? 2 : 1,
    gameId,
    matchId,
    players: [p1, p2],
    revision: 0,
    state: gameId === ENERGY_GAME_ID ? createEnergy(seed) : createDusk(seed),
    started: false,
    acted: [false, false],
    queueReady: [true, true],
    completion: null,
    noShow: false,
  }
}

const within = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const count = (n: number, max: number) => Number.isInteger(n) && within(n, 0, max)
const flags = (pair: boolean[]) => Array.isArray(pair) && pair.length === 2 && pair.every((v) => typeof v === 'boolean')
type LegacyEnergyState = Omit<EnergyState, 'fighters' | 'bursts'> & {
  fighters: [
    Omit<EnergyFighter, 'aimX' | 'aimY' | 'kicking'>,
    Omit<EnergyFighter, 'aimX' | 'aimY' | 'kicking'>,
  ]
}

function shotIds(s: EnergyState | LegacyEnergyState) {
  const ids = new Set<number>()
  return (shot: EnergyState['bolts'][number] | EnergyState['bursts'][number]) => {
    valid(
      shot &&
        count(shot.owner, 1) &&
        [1, 2, 3].includes(shot.power) &&
        count(shot.id, 2 * s.tick + 1) &&
        shot.id >= 2 &&
        shot.id % 2 === shot.owner &&
        !ids.has(shot.id),
    )
    ids.add(shot.id)
  }
}

function unitSpeed(vx: number, vy: number, speed: number) {
  return Number.isFinite(vx) && Number.isFinite(vy) && Math.abs(Math.hypot(vx, vy) - speed) < 1e-6
}

function energy(s: EnergyState) {
  const { left, top, right, bottom } = ENERGY_BOUNDS
  for (const f of s.fighters) {
    valid(
      within(f.x, left, right) && within(f.y, top, bottom) &&
        within(f.origin?.x, left, right) && within(f.origin?.y, top, bottom),
    )
    valid(
      typeof f.blinking === 'boolean' &&
        typeof f.kicking === 'boolean' &&
        unitSpeed(f.aimX, f.aimY, 1) &&
        count(f.charge, ENERGY_MAX_CHARGE) &&
        count(f.cool, ENERGY_SHOTS[3].cool) &&
        count(f.phase, 11) &&
        count(f.blinkCd, ENERGY_BLINK) &&
        count(f.strike, f.kicking ? 15 : 10) &&
        (!f.kicking || f.strike > 0) &&
        count(f.cast, 14),
    )
  }
  valid(Array.isArray(s.bolts) && s.bolts.length <= 28 && Array.isArray(s.bursts) && s.bursts.length <= 32)
  const checkId = shotIds(s)
  let previousId = 0
  for (const b of s.bolts) {
    checkId(b)
    valid(
      b.id > previousId &&
        within(b.x, 0, ENERGY_WIDTH) &&
        within(b.y, 0, ENERGY_HEIGHT) &&
        unitSpeed(b.vx, b.vy, ENERGY_SHOTS[b.power].speed),
    )
    previousId = b.id
  }
  for (const burst of s.bursts) {
    checkId(burst)
    valid(
      within(burst.x, 0, ENERGY_WIDTH) &&
        within(burst.y, 0, ENERGY_HEIGHT) &&
        burst.radius === ENERGY_SHOTS[burst.power].radius &&
        count(burst.age, ENERGY_BURST_TICKS - 1) &&
        burst.age <= s.tick - Math.floor(burst.id / 2),
    )
  }
}

function upgradeEnergy(s: LegacyEnergyState): EnergyState {
  valid(!('bursts' in s))
  for (const f of s.fighters) {
    valid(
      within(f.x, 78, 1202) && within(f.y, 139, 593) &&
        within(f.origin?.x, 78, 1202) && within(f.origin?.y, 139, 593),
    )
    valid(
      !('aimX' in f || 'aimY' in f || 'kicking' in f) &&
        typeof f.blinking === 'boolean' &&
        count(f.charge, 54) &&
        count(f.cool, 30) &&
        count(f.phase, 12) &&
        count(f.blinkCd, 99) &&
        count(f.strike, 13) &&
        count(f.cast, 14),
    )
  }
  valid(Array.isArray(s.bolts) && s.bolts.length <= 16)
  const checkId = shotIds(s)
  const oldSpeeds = { 1: 14, 2: 17, 3: 21 }
  const bolts = s.bolts.map((b) => {
    checkId(b)
    valid(
      within(b.x, -60, 1340) &&
        within(b.y, -60, 780) &&
        unitSpeed(b.vx, b.vy, oldSpeeds[b.power]),
    )
    const scale = ENERGY_SHOTS[b.power].speed / Math.hypot(b.vx, b.vy)
    return {
      ...b,
      x: Math.max(0, Math.min(ENERGY_WIDTH, b.x * 1.5)),
      y: Math.max(0, Math.min(ENERGY_HEIGHT, b.y * 1.5)),
      vx: b.vx * scale,
      vy: b.vy * scale,
    }
  })
  const fighter = (f: LegacyEnergyState['fighters'][number], aimX: number): EnergyFighter => ({
    ...f,
    x: f.x * 1.5,
    y: f.y * 1.5,
    vx: Math.max(-512, Math.min(512, f.vx * 1.5)),
    vy: Math.max(-512, Math.min(512, f.vy * 1.5)),
    origin: { x: f.origin.x * 1.5, y: f.origin.y * 1.5 },
    aimX,
    aimY: 0,
    kicking: false,
    charge: f.charge >= 32
      ? ENERGY_CHARGE + Math.floor((f.charge - 32) * (ENERGY_MAX_CHARGE - ENERGY_CHARGE) / 22)
      : f.charge ? Math.max(1, Math.floor(f.charge * ENERGY_CHARGE / 32)) : 0,
    cool: Math.min(f.cool, ENERGY_SHOTS[3].cool),
    strike: Math.min(f.strike, 10),
    phase: Math.min(f.phase, 11),
  })
  return {
    ...s,
    fighters: [fighter(s.fighters[0], 1), fighter(s.fighters[1], -1)],
    bolts: bolts.sort((a, b) => a.id - b.id),
    bursts: [],
  }
}

function dusk(s: DuskState) {
  valid(!('bolts' in s) && s.fighters[1].x - s.fighters[0].x >= 109.999)
  for (const f of s.fighters) {
    valid(within(f.x, 90, 1190) && within(f.y, 0, 160) && count(f.dodge, 15) && count(f.cool, 65) && count(f.buffer, 9))
    valid(
      count(f.frame, 40) &&
        (f.move === null ||
          (typeof f.move === 'string' && Object.hasOwn(strikes, f.move) && f.frame < strikes[f.move].end)),
    )
    valid([null, 'dodge', 'kick', 'punch', 'rush'].includes(f.queued) && count(f.combo, 5400) && count(f.link, 43))
    valid([f.heldJump, f.heldDodge, f.guard, f.blocked].every((v) => typeof v === 'boolean'))
  }
}

export function parseFighterCheckpoint(
  data: unknown,
  gameId: string,
  matchId: string,
  seed: number,
  p1: string,
  p2: string,
): FighterCheckpoint {
  const row = data as FighterCheckpoint
  valid(
    isFighterGame(gameId) &&
      (row?.version === 1 || (row?.version === 2 && gameId === ENERGY_GAME_ID)) &&
      row.gameId === gameId &&
      row.matchId === matchId &&
      count(row.revision, Number.MAX_SAFE_INTEGER),
  )
  valid(
    Array.isArray(row.players) &&
      row.players.length === 2 &&
      row.players[0] === p1 &&
      row.players[1] === p2 &&
      p1 !== p2,
  )
  valid(
    flags(row.acted) && flags(row.queueReady) && typeof row.started === 'boolean' && typeof row.noShow === 'boolean',
  )
  const { state: s, completion: end } = row
  const finalTick =
    gameId === ENERGY_GAME_ID ? (ENERGY_HZ * ENERGY_DURATION_MS) / 1000 : (DUSK_HZ * DUSK_DURATION_MS) / 1000
  valid(
    count(s?.tick, finalTick) &&
      s.arena === (seed >>> 0) % 3 &&
      s.done === (end !== null) &&
      Array.isArray(s.fighters) &&
      s.fighters.length === 2,
  )
  valid(row.started ? row.queueReady.every(Boolean) && !row.noShow : s.tick === 0 && !row.acted.some(Boolean) && !end)
  for (const f of s.fighters)
    valid(
      f &&
        count(f.hp, 100) &&
        count(f.meter, 100) &&
        within(f.vx, -512, 512) &&
        within(f.vy, -512, 512) &&
        count(f.hit, 13) &&
        count(f.stun, 15),
    )
  let rowForRuntime = row
  if (gameId === ENERGY_GAME_ID) {
    const state = row.version === 1 ? upgradeEnergy(s as LegacyEnergyState) : (s as EnergyState)
    energy(state)
    if (row.version === 1) rowForRuntime = { ...row, version: 2, state }
  } else dusk(s as DuskState)
  const [a, b] = s.fighters.map((f) => f.hp)
  const done = s.tick === finalTick || !a || !b
  if (end !== null) {
    valid(end && end.scoreP1 === a && end.scoreP2 === b && [null, 'p1', 'p2'].includes(end.winnerSeat))
    if (done) {
      const active = row.acted.some(Boolean)
      valid(
        end.reason === (active ? 'completed' : 'inactivity') &&
          end.winnerSeat === (!active || a === b ? null : a > b ? 'p1' : 'p2'),
      )
    } else valid(end.reason === 'disconnect' || (end.reason === 'forfeit' && end.winnerSeat !== null))
  } else valid(!done)
  return rowForRuntime
}

export async function insertFighterCheckpoint(client: PoolClient, row: FighterCheckpoint, runId: string) {
  await client.query('INSERT INTO fighter_checkpoints(match_id,run_id,revision,data) VALUES($1,$2,$3,$4)', [
    row.matchId,
    runId,
    row.revision,
    row,
  ])
}

// The caller holds either the tournament run lease row or the casual owner
// lock through commit. An ambiguous commit can only retry identical bytes.
export async function saveFighterCheckpoint(client: PoolClient, row: FighterCheckpoint, runId: string | null) {
  const result = await client.query(
    `UPDATE fighter_checkpoints SET revision=$3,data=$4
   WHERE match_id=$1 AND run_id IS NOT DISTINCT FROM $2 AND
     (revision=$3::bigint-1 OR (revision=$3 AND data=$4::jsonb))`,
    [row.matchId, runId, row.revision, row],
  )
  if (result.rowCount !== 1) throw Error('FIGHTER_CHECKPOINT_FENCED')
}
