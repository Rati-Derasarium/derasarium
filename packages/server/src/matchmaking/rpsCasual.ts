import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { FriendMatchRules } from '@derasarium/shared'
import { tournamentTx } from '../competitions/tournamentPersistence'
import { saveRpsCheckpoint, type RpsCheckpoint } from './rpsCheckpoint'
import type { db } from '../db/client'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Player = { username: string; isGuest: boolean }
export type RpsContext = {
  mode: 'PvP' | 'Friend' | 'Tournament' | 'Competition'
  players: [Player, Player]
  customRules?: FriendMatchRules
  rematchOfMatchId: string | null
}
export function parseContext(input: unknown, stake: number): RpsContext {
  const c = input as RpsContext
  if (
    !c ||
    !['PvP', 'Friend', 'Tournament', 'Competition'].includes(c.mode) ||
    !Array.isArray(c.players) ||
    c.players.length !== 2 ||
    !c.players.every(
      (p) => typeof p?.username === 'string' && typeof p.isGuest === 'boolean' && (!p.isGuest || stake === 0),
    ) ||
    !(c.rematchOfMatchId === null || typeof c.rematchOfMatchId === 'string') ||
    (c.customRules !== undefined &&
      (!c.customRules ||
        Object.keys(c.customRules).some((key) => key !== 'allowRematch') ||
        (c.customRules.allowRematch !== undefined && typeof c.customRules.allowRematch !== 'boolean')))
  )
    throw Error('INVALID_RPS_CONTEXT')
  return c
}

// Each API boot fences the prior casual owner, including outstanding writes.
// Tournament owners instead use the existing fenced authority run leases.
export async function claimCasualRps() {
  const token = randomUUID()
  await tournamentTx(async (c) => {
    await c.query(
      'INSERT INTO rps_checkpoint_owner(singleton,token) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET token=excluded.token',
      [token],
    )
  })
  return token
}

async function lock(tx: Tx, token: string) {
  const result = await tx.execute(sql`SELECT singleton FROM rps_checkpoint_owner WHERE token=${token} FOR SHARE`)
  if (result.rowCount !== 1) throw Error('RPS_OWNER_FENCED')
}
export async function insertCasualRps(tx: Tx, token: string, row: RpsCheckpoint, context: RpsContext) {
  await lock(tx, token)
  await tx.execute(sql`INSERT INTO rps_checkpoints(match_id,revision,data,context)
  VALUES(${row.matchId},${row.revision},${JSON.stringify(row)}::jsonb,${JSON.stringify(context)}::jsonb)`)
}
export function saveCasualRps(token: string, row: RpsCheckpoint) {
  return tournamentTx(async (c) => {
    const owner = await c.query('SELECT singleton FROM rps_checkpoint_owner WHERE token=$1 FOR SHARE', [token])
    if (owner.rowCount !== 1) throw Error('RPS_OWNER_FENCED')
    await saveRpsCheckpoint(c, row, null)
  })
}
export async function removeCasualRps(tx: Tx, token: string, id: string) {
  await lock(tx, token)
  const result = await tx.execute(sql`DELETE FROM rps_checkpoints WHERE match_id=${id} AND run_id IS NULL`)
  if (result.rowCount !== 1) throw Error('RPS_CHECKPOINT_MISSING')
}
