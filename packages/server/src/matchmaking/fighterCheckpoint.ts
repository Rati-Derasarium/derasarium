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
  type DuskState,
  type EnergyState,
  strikes,
} from '@derasarium/shared'
import type { RealtimeMatchCompletion } from './realtimeDuel'

export type FighterCheckpoint = {
  version: 1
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
    version: 1,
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
function energy(s: EnergyState) {
  for (const f of s.fighters) {
    valid(
      within(f.x, 78, 1202) && within(f.y, 139, 593) && within(f.origin?.x, 78, 1202) && within(f.origin?.y, 139, 593),
    )
    valid(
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
  const ids = new Set<number>()
  for (const b of s.bolts) {
    valid(
      b &&
        count(b.owner, 1) &&
        [1, 2, 3].includes(b.power) &&
        count(b.id, 2 * s.tick + 1) &&
        b.id >= 2 &&
        b.id % 2 === b.owner &&
        !ids.has(b.id),
    )
    ids.add(b.id)
    valid(
      within(b.x, -60, 1340) &&
        within(b.y, -60, 780) &&
        Math.abs(Math.hypot(b.vx, b.vy) - [0, 14, 17, 21][b.power]) < 1e-6 &&
        Number.isFinite(b.vx) &&
        Number.isFinite(b.vy),
    )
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
      row?.version === 1 &&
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
  if (gameId === ENERGY_GAME_ID) energy(s as EnergyState)
  else dusk(s as DuskState)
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
  return row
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
