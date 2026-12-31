import type { PoolClient } from 'pg'
import {
  RPS_MAX_DURATION_MS,
  RPS_MAX_ROUNDS,
  RPS_ROUND_DURATION_MS,
  RPS_TARGET_WINS,
  isRpsSign,
  rpsOutcome,
  type RpsRoundResult,
  type RpsSign,
} from '@derasarium/shared'
import type { RpsMatchCompletion } from './rpsPvp'

type SavedSeat = { userId: string; score: number; sign: RpsSign | null }
export type RpsCheckpoint = {
  version: 1
  matchId: string
  revision: number
  // Only presence-gated queue matches carry an acknowledgement per seat.
  queueReady?: [boolean, boolean]
  p1: SavedSeat
  p2: SavedSeat
  round: number
  remainingMs: number
  hardRemainingMs: number
  lastRound: { p1: RpsRoundResult; p2: RpsRoundResult } | null
  completion: RpsMatchCompletion | null
}

export function initialRpsCheckpoint(matchId: string, p1: string, p2: string): RpsCheckpoint {
  return {
    version: 1,
    matchId,
    revision: 0,
    round: 1,
    remainingMs: RPS_ROUND_DURATION_MS,
    hardRemainingMs: RPS_MAX_DURATION_MS,
    p1: { userId: p1, sign: null, score: 0 },
    p2: { userId: p2, sign: null, score: 0 },
    lastRound: null,
    completion: null,
  }
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('INVALID_RPS_CHECKPOINT')
}
const range = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max
const sign = (s: unknown) => s === null || isRpsSign(s)

// Validate both projections before releasing a saved round to either player. Never
// spread persisted objects into a socket payload: only these known fields may leave.
export function parseRpsCheckpoint(data: unknown, matchId: string, p1: string, p2: string): RpsCheckpoint {
  const r = data as RpsCheckpoint
  requireValid(
    r?.version === 1 && r.matchId === matchId && p1 && p2 && p1 !== p2 && r.p1?.userId === p1 && r.p2?.userId === p2,
  )
  if (r.queueReady !== undefined) {
    requireValid(Array.isArray(r.queueReady) && r.queueReady.length === 2 && r.queueReady.every(v => typeof v === 'boolean'))
  }
  requireValid(range(r.revision, Number.MAX_SAFE_INTEGER) && range(r.round, RPS_MAX_ROUNDS) && r.round > 0)
  requireValid(
    range(r.remainingMs, RPS_ROUND_DURATION_MS) &&
      range(r.hardRemainingMs, RPS_MAX_DURATION_MS) &&
      r.remainingMs <= r.hardRemainingMs,
  )
  for (const seat of [r.p1, r.p2]) requireValid(range(seat.score, RPS_TARGET_WINS) && sign(seat.sign))
  requireValid(!(r.p1.sign && r.p2.sign))
  const end = r.completion
  const a = r.p1.score,
    b = r.p2.score
  const leader = a === b ? null : a > b ? 'p1' : 'p2'
  if (end !== null) {
    requireValid(end && end.scoreP1 === a && end.scoreP2 === b && [null, 'p1', 'p2'].includes(end.winnerSeat))
    switch (end.reason) {
      case 'completed':
        requireValid(Math.max(a, b) === RPS_TARGET_WINS && leader && leader === end.winnerSeat)
        break
      case 'round-limit':
        requireValid(end.winnerSeat === leader && (r.round === RPS_MAX_ROUNDS || !r.hardRemainingMs))
        break
      case 'inactivity':
        requireValid(!end.winnerSeat)
        break
      case 'forfeit':
        requireValid(end.winnerSeat)
        break
      case 'disconnect':
        break
      default:
        throw Error('INVALID_RPS_COMPLETION')
    }
  }
  const resolved = end !== null && end.reason !== 'forfeit' && end.reason !== 'disconnect'
  const previous = resolved ? r.round : r.round - 1
  requireValid(a + b <= previous && (resolved || Math.max(a, b) < RPS_TARGET_WINS))
  requireValid((previous === 0) === (r.lastRound === null))
  if (r.lastRound) {
    const x = r.lastRound.p1,
      y = r.lastRound.p2
    requireValid(
      x?.round === previous && y?.round === previous && x.reason === y.reason && sign(x.yourSign) && sign(y.yourSign),
    )
    if (x.reason === 'choices') {
      requireValid(x.yourSign && y.yourSign && x.opponentSign === y.yourSign && y.opponentSign === x.yourSign)
      requireValid(
        x.outcome === rpsOutcome(x.yourSign, y.yourSign) && y.outcome === rpsOutcome(y.yourSign, x.yourSign),
      )
    } else {
      requireValid(x.reason === 'timeout' && !x.opponentSign && !y.opponentSign && !(x.yourSign && y.yourSign))
      requireValid((!x.yourSign && !y.yourSign) === (end?.reason === 'inactivity'))
      requireValid(
        x.outcome === (x.yourSign ? 'win' : y.yourSign ? 'loss' : 'tie') &&
          y.outcome === (y.yourSign ? 'win' : x.yourSign ? 'loss' : 'tie'),
      )
    }
    requireValid((x.outcome !== 'win' || a > 0) && (y.outcome !== 'win' || b > 0))
    for (const result of [x, y])
      requireValid(
        Object.keys(result).every((k) => ['round', 'yourSign', 'opponentSign', 'outcome', 'reason'].includes(k)),
      )
  }
  return r
}

export async function insertRpsCheckpoint(client: PoolClient, row: RpsCheckpoint, runId: string) {
  await client.query('INSERT INTO rps_checkpoints(match_id,run_id,revision,data) VALUES($1,$2,$3,$4)', [
    row.matchId,
    runId,
    row.revision,
    row,
  ])
}

// The caller holds either the tournament run lease row or the casual owner
// lock through commit. An ambiguous commit can only retry identical bytes.
export async function saveRpsCheckpoint(client: PoolClient, row: RpsCheckpoint, runId: string | null) {
  const result = await client.query(
    `UPDATE rps_checkpoints SET revision=$3,data=$4
   WHERE match_id=$1 AND run_id IS NOT DISTINCT FROM $2 AND
     (revision=$3::bigint-1 OR (revision=$3 AND data=$4::jsonb))`,
    [row.matchId, runId, row.revision, row],
  )
  if (result.rowCount !== 1) throw Error('RPS_CHECKPOINT_FENCED')
}
