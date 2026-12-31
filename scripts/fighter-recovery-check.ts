import assert from 'node:assert/strict'
import {
  DUSK_GAME_ID,
  ENERGY_GAME_ID,
  neutralDusk,
  neutralEnergy,
  type EnergyStatePayload,
  type DuskStatePayload,
} from '@derasarium/shared'
import { DuskPvpRuntime } from '../packages/server/src/matchmaking/duskPvp'
import { EnergyPvpRuntime } from '../packages/server/src/matchmaking/energyPvp'
import {
  initialFighterCheckpoint,
  parseFighterCheckpoint,
  type FighterCheckpoint,
} from '../packages/server/src/matchmaking/fighterCheckpoint'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'

function player(userId: string) {
  const frames: (EnergyStatePayload | DuskStatePayload)[] = []
  const socket = {
    connected: true,
    data: { userId },
    get volatile() {
      return socket
    },
    emit(event: string, payload: EnergyStatePayload | DuskStatePayload) {
      if (event.endsWith(':state')) frames.push(payload)
    },
  } as unknown as MatchmakingSocket
  return { socket, userId, view: () => frames.at(-1)! }
}
async function verify(gameId: string) {
  let now = 0
  const matchId = 'test',
    ref = { matchId },
    seed = 19
  const make = () => (gameId === DUSK_GAME_ID ? new DuskPvpRuntime(() => now) : new EnergyPvpRuntime(() => now))
  const runtime = make(),
    p1 = player('a'),
    p2 = player('b')
  const original = initialFighterCheckpoint(gameId, matchId, seed, 'a', 'b')
  const parse = (row: unknown) => parseFighterCheckpoint(row, gameId, matchId, seed, 'a', 'b')
  const writes: FighterCheckpoint[] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const save = async (row: FighterCheckpoint) => {
    writes.push(parse(row))
    await held
  }
  let outcomes = 0
  const params = {
    matchId,
    seed,
    p1,
    p2,
    checkpoint: original,
    save,
    onComplete: () => {
      outcomes++
    },
  }
  runtime.startSession(params)
  runtime.handleSync(p1.socket, ref)
  runtime.handleSync(p2.socket, ref)
  if (runtime instanceof DuskPvpRuntime)
    runtime.handleInput(p1.socket, { matchId, seq: 1, input: { ...neutralDusk(), kick: true } })
  else runtime.handleInput(p1.socket, { matchId, seq: 1, input: { ...neutralEnergy(), fire: true } })
  for (now = 50; now <= 350; now += 50) runtime.handleSync(p1.socket, ref)
  now = 350
  await Promise.resolve()
  assert.equal(p1.view().state.tick, 0, 'sync cannot expose an uncommitted simulation')
  assert.equal(writes.length, 1)
  release()
  await runtime.flush()
  const checkpoint = writes.at(-1)!
  assert.equal(checkpoint.state.tick, 21)
  assert.equal(checkpoint.acted[0], true)
  assert.ok(writes.length <= 2)
  runtime.close()
  console.log('PASS', gameId, 'serializes writes and coalesces pending frames before publication')
  for (const bad of [
    { players: ['b', 'a'] },
    { gameId: 'other' },
    { revision: -1 },
    { state: { ...checkpoint.state, tick: 9999 } },
    { state: { ...checkpoint.state, done: true } },
    { completion: { winnerSeat: 'p2' } },
  ])
    assert.throws(() => parse({ ...checkpoint, ...bad }))
  console.log('PASS', gameId, 'rejects mismatched seats, game, revision, clock and outcome')
  const next = make()
  next.setListening(false)
  next.startSession({ ...params, checkpoint, recovering: true })
  now += 120000
  next.setListening(true)
  next.handleSync(p1.socket, ref)
  next.handleForfeit(p1.socket, ref)
  now += 59000
  next.handleSync(p1.socket, ref)
  assert.equal(outcomes, 0)
  assert.ok(p1.view().recovering)
  assert.deepEqual(p1.view().state, checkpoint.state)
  next.handleSync(p2.socket, ref)
  assert.ok(!p1.view().recovering)
  assert.deepEqual(p2.view().state, checkpoint.state)
  now += 50
  next.handleSync(p2.socket, ref)
  await next.flush()
  assert.equal(p2.view().state.tick, 24)
  next.close()
  console.log('PASS', gameId, 'listening and two syncs gate the clock and preserve the exact frame')
  // Both seats return to a lobby that crashed before its first start. A second
  // crash must never roll a published start back to a pre-start cancellation.
  const starting = make()
  let commitStart!: () => void
  const startGate = new Promise<void>((resolve) => {
    commitStart = resolve
  })
  let starts = 0
  starting.startSession({
    ...params,
    recovering: true,
    save: async (row) => {
      starts++
      await startGate
      await save(row)
    },
  })
  starting.handleSync(p1.socket, ref)
  starting.handleSync(p2.socket, ref)
  const accepted =
    starting instanceof DuskPvpRuntime
      ? starting.handleInput(p1.socket, { matchId, seq: 2, input: { ...neutralDusk(), kick: true } })
      : starting.handleInput(p1.socket, { matchId, seq: 2, input: { ...neutralEnergy(), fire: true } })
  assert.ok(!accepted && starting.isRecovering(matchId) && p1.view().recovering && p2.view().recovering)
  starting.handleForfeit(p1.socket, ref)
  starting.handleSync(p2.socket, ref)
  now += 61000
  starting.handleSync(p1.socket, ref)
  assert.equal(starts, 1)
  commitStart()
  await starting.flush()
  const admitted = writes.at(-1)!
  assert.ok(admitted.started && !admitted.noShow && !admitted.completion && admitted.state.tick === 0)
  assert.ok(!p1.view().recovering && !p2.view().recovering)
  now += 50
  starting.handleSync(p1.socket, ref)
  await starting.flush()
  assert.equal(p1.view().state.tick, 3)
  starting.close()
  const restartAgain = make()
  restartAgain.startSession({ ...params, checkpoint: admitted, recovering: true, onComplete: () => {} })
  restartAgain.handleSync(p1.socket, ref)
  now += 60001
  restartAgain.handleSync(p2.socket, ref)
  await restartAgain.flush()
  assert.equal(writes.at(-1)?.completion?.winnerSeat, 'p1')
  restartAgain.close()
  console.log('PASS', gameId, 'pre-start recovery saves once before accepting play and survives a second crash')
  const expired = make()
  expired.startSession({ ...params, checkpoint, recovering: true })
  expired.handleSync(p2.socket, ref)
  now += 60001
  expired.handleSync(p1.socket, ref)
  await expired.flush()
  assert.equal(outcomes, 1)
  assert.equal(writes.at(-1)?.completion?.winnerSeat, 'p2')
  expired.close()
  console.log('PASS', gameId, 'late sync cannot undo a single disconnect decision')
  const unstarted = make()
  let cancellations = 0
  const beforeStart = {
    ...params,
    recovering: true,
    onNoShow: () => {
      cancellations++
    },
  }
  unstarted.startSession(beforeStart)
  unstarted.handleSync(p1.socket, ref)
  now += 60001
  unstarted.handleSync(p2.socket, ref)
  await unstarted.flush()
  assert.equal(cancellations, 1)
  const cancelled = writes.at(-1)!
  assert.ok(cancelled.noShow && !cancelled.completion && !cancelled.started)
  unstarted.close()
  const replay = make()
  replay.startSession({ ...beforeStart, checkpoint: cancelled })
  assert.equal(cancellations, 2)
  assert.equal(outcomes, 1)
  replay.close()
  console.log('PASS', gameId, 'a pre-start timeout replays a cancellation without a win')
}
async function main() {
  await verify(ENERGY_GAME_ID)
  await verify(DUSK_GAME_ID)
}
main().catch((err) => {
  console.error('FAIL', err)
  process.exitCode = 1
})
