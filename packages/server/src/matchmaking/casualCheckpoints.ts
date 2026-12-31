import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { FriendMatchRules } from '@derasarium/shared'
import { tournamentTx } from '../competitions/tournamentPersistence'
import { saveRpsCheckpoint, type RpsCheckpoint } from './rpsCheckpoint'
import { saveFighterCheckpoint, type FighterCheckpoint } from './fighterCheckpoint'
import { fighterCheckpoints, rpsCheckpoints } from '../db/schema'
import type { db } from '../db/client'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Player = { username: string; isGuest: boolean }
export type CasualContext = {
  mode: 'PvP' | 'Friend' | 'Tournament' | 'Competition'
  players: [Player, Player]
  customRules?: FriendMatchRules
  rematchOfMatchId: string | null
}
export function parseContext(input: unknown, stake: number): CasualContext {
  const c = input as CasualContext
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
    throw Error('INVALID_CASUAL_CONTEXT')
  return c
}

// Fighters share the existing RPS owner because one API serves all casual games.
// Each API boot fences the prior casual owner, including outstanding writes.
// Tournament owners instead use the existing fenced authority run leases.
export async function claimCasualOwner() {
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
export async function insertCasualCheckpoint(
  tx: Tx,
  token: string,
  row: RpsCheckpoint | FighterCheckpoint,
  context: CasualContext,
) {
  await lock(tx, token)
  const table = 'gameId' in row ? fighterCheckpoints : rpsCheckpoints
  await tx.insert(table).values({ matchId: row.matchId, revision: row.revision, data: row, context })
}
export function saveCasualCheckpoint(token: string, row: RpsCheckpoint | FighterCheckpoint) {
  return tournamentTx(async (c) => {
    const owner = await c.query('SELECT singleton FROM rps_checkpoint_owner WHERE token=$1 FOR SHARE', [token])
    if (owner.rowCount !== 1) throw Error('RPS_OWNER_FENCED')
    if ('gameId' in row) await saveFighterCheckpoint(c, row, null)
    else await saveRpsCheckpoint(c, row, null)
  })
}
export async function removeCasualCheckpoint(tx: Tx, token: string, id: string, fighter: boolean) {
  await lock(tx, token)
  const table = fighter ? fighterCheckpoints : rpsCheckpoints
  const result = await tx.execute(sql`DELETE FROM ${table} WHERE match_id=${id} AND run_id IS NULL`)
  if (result.rowCount !== 1) throw Error('CASUAL_CHECKPOINT_MISSING')
}
