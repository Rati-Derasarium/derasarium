import './require-disposable-test-database.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  DUSK_GAME_ID,
  ENERGY_GAME_ID,
  ENERGY_AUTHORITY_VERSION,
  neutralDusk,
  neutralEnergy,
  type DuskStatePayload,
  type EnergyStatePayload,
} from '@derasarium/shared'
import { pool } from '../packages/server/src/db/client'
import { ensureSignupGrant, getBalances } from '../packages/server/src/wallet/ledger'
import {
  clearCheckpointedMatches,
  createMatch,
  createMatchForQueue,
  handleMatchReady,
  getLiveMatchForParticipant,
  handleReconnect,
  recoverOrphanMatches,
  configureTerminalResolutionRetryForTests,
} from '../packages/server/src/matchmaking/matches'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'
import { duskPvpRuntime } from '../packages/server/src/matchmaking/duskPvp'
import { energyPvpRuntime } from '../packages/server/src/matchmaking/energyPvp'
import { saveCasualCheckpoint } from '../packages/server/src/matchmaking/casualCheckpoints'
import type { FighterCheckpoint } from '../packages/server/src/matchmaking/fighterCheckpoint'

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 400; i++) {
    if (await predicate()) return
    await delay(25)
  }
  throw Error('Timed out waiting for checkpoint or result')
}
function player(userId = 'duel_' + randomUUID().slice(0, 12)) {
  const states: (DuskStatePayload | EnergyStatePayload)[] = []
  const socket = {
    id: randomUUID(),
    connected: true,
    data: { userId, username: userId, isGuest: false, readyAck: true },
    handshake: { auth: { energyVersion: ENERGY_AUTHORITY_VERSION, resumeControllerId: randomUUID() } },
    get volatile() {
      return socket
    },
    emit: (event: string, state: DuskStatePayload | EnergyStatePayload) => {
      if (event === 'energy:state' || event === 'dusk:state') states.push(state)
      return true
    },
  } as unknown as MatchmakingSocket
  return { userId, username: userId, currency: 'COINS' as const, stake: 25, socket, view: () => states.at(-1) }
}
async function saved(matchId: string): Promise<FighterCheckpoint | undefined> {
  return (await pool.query('SELECT data FROM fighter_checkpoints WHERE match_id=$1 AND run_id IS NULL', [matchId]))
    .rows[0]?.data
}
function close() {
  duskPvpRuntime.close()
  energyPvpRuntime.close()
  clearCheckpointedMatches()
  configureTerminalResolutionRetryForTests({ failureInjector: null, retryDelayMs: null })
}
async function verify(gameId: string) {
  const check = (name: string, ok: unknown) => {
    assert.ok(ok, name)
    console.log('PASS ' + gameId + ' ' + name)
  }
  const runtime = gameId === DUSK_GAME_ID ? duskPvpRuntime : energyPvpRuntime
  await recoverOrphanMatches()
  const a = player(),
    b = player()
  for (const p of [a, b]) {
    await pool.query('INSERT INTO users(id,username,password_hash) VALUES($1,$1::text,$2)', [p.userId, randomUUID()])
    await ensureSignupGrant(p.userId)
  }
  const balances = async () => String(await Promise.all([a, b].map(async (p) => (await getBalances(p.userId)).coins)))
  const matchId = await createMatch(gameId, a, b, 101, undefined, 'Friend', { allowRematch: false })
  assert.ok(matchId)
  const ref = { matchId }
  const owner = (await pool.query('SELECT token FROM rps_checkpoint_owner')).rows[0].token
  check(
    'admission saves the opening frame with both stakes held',
    (await saved(matchId))?.state.tick === 0 && (await balances()) === '975,975',
  )
  runtime.handleSync(a.socket, ref)
  runtime.handleSync(b.socket, ref)
  if (gameId === DUSK_GAME_ID)
    duskPvpRuntime.handleInput(a.socket, { matchId, seq: 1, input: { ...neutralDusk(), kick: true, jump: true } })
  else
    energyPvpRuntime.handleInput(a.socket, { matchId, seq: 1, input: { ...neutralEnergy(), fire: true, blink: true } })
  await until(() => !!b.view()?.state.tick)
  await runtime.flush()
  close()
  const row = (await saved(matchId))!
  const first = row.state.fighters[0]
  check(
    'in-flight attacks and activity saved',
    row.started &&
      row.acted[0] &&
      !row.acted[1] &&
      ('charge' in first ? first.charge > 0 && first.blinkCd > 0 : first.move === 'kick' && first.y > 0),
  )
  await recoverOrphanMatches()
  await assert.rejects(saveCasualCheckpoint(owner, { ...row, revision: row.revision + 1 }), /RPS_OWNER_FENCED/)
  check(
    'old owner fenced without a second charge',
    (await saved(matchId))?.revision === row.revision && (await balances()) === '975,975',
  )
  const a2 = player(a.userId),
    b2 = player(b.userId),
    other = player()
  check(
    'outsider cannot claim a seat',
    !handleReconnect(other.userId, other.socket) && !getLiveMatchForParticipant(matchId, other.userId),
  )
  assert.ok(handleReconnect(a2.userId, a2.socket))
  runtime.handleSync(a2.socket, ref)
  runtime.handleForfeit(a2.socket, ref)
  await delay(120)
  assert.deepEqual(a2.view()?.state, row.state)
  check(
    'first seat cannot run down the clock or forfeit alone',
    a2.view()?.recovering && (await saved(matchId))?.revision === row.revision,
  )
  assert.ok(handleReconnect(b2.userId, b2.socket))
  runtime.handleSync(b2.socket, ref)
  assert.deepEqual(b2.view()?.state, row.state)
  check(
    'same seats and full state return after two syncs',
    !a2.view()?.recovering && b2.view()?.seat === 1 && a2.view()?.seat === 0 && !runtime.handleSync(b.socket, ref),
  )
  await until(() => (b2.view()?.state.tick ?? 0) > row.state.tick)
  let interrupted = false
  configureTerminalResolutionRetryForTests({
    failureInjector: async () => {
      interrupted = true
      throw Error('simulated settlement gap')
    },
    retryDelayMs: 10000,
  })
  runtime.handleForfeit(b2.socket, ref)
  await until(() => interrupted)
  const end = (await saved(matchId))!
  check(
    'durable result before payout',
    end.completion?.winnerSeat === 'p1' && end.completion.reason === 'forfeit' && (await balances()) === '975,975',
  )
  close()
  let attempts = 0
  configureTerminalResolutionRetryForTests({
    failureInjector: async (id, attempt) => {
      assert.equal(id, matchId)
      attempts = attempt
      if (attempt <= 4) throw Object.assign(Error('temporary settlement outage'), { code: '08006' })
    },
    retryDelayMs: 20,
  })
  await recoverOrphanMatches()
  await until(async () => !(await saved(matchId)))
  configureTerminalResolutionRetryForTests({})
  check('fifth attempt settles saved result after four connection failures without another boot', attempts === 5)
  await recoverOrphanMatches()
  const history = (await pool.query('SELECT * FROM matches_history WHERE id=$1', [matchId])).rows[0]
  check(
    'one payout and original score after repeated recovery',
    history.winner_id === a.userId &&
      history.score_p1 === end.completion?.scoreP1 &&
      Number(history.seed) === 101 &&
      (await balances()) === '1025,975',
  )
  const qa = player(a.userId),
    qb = player(b.userId)
  const id = (await createMatchForQueue(gameId, qa, qb, 102)).matchId
  assert.ok(id)
  handleMatchReady(qa.socket, { matchId: id })
  close()
  await recoverOrphanMatches()
  const waiting = player(a.userId),
    otherSeat = player(b.userId)
  assert.ok(handleReconnect(a.userId, waiting.socket))
  runtime.handleSync(waiting.socket, { matchId: id })
  await delay(120)
  check(
    'pre-start queue waits at tick zero',
    waiting.view()?.recovering && waiting.view()?.state.tick === 0 && !(await saved(id))?.started,
  )
  assert.ok(handleReconnect(b.userId, otherSeat.socket))
  runtime.handleSync(otherSeat.socket, { matchId: id })
  await until(() => (waiting.view()?.state.tick ?? 0) > 0)
  runtime.handleForfeit(waiting.socket, { matchId: id })
  await until(async () => !(await saved(id)))
  check('recovered queue settles exactly once', (await balances()) === '1000,1000')
}
async function main() {
  await verify(ENERGY_GAME_ID)
  await verify(DUSK_GAME_ID)
}
main()
  .catch((e) => {
    console.error('FAIL fighter restart', e)
    process.exitCode = 1
  })
  .finally(async () => {
    close()
    await pool.end()
  })
