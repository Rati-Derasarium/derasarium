import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { bot } from '../games/georgian-joker/rules'
import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import type { JokerView } from '@derasarium/shared'
import { JokerTables, type NinesPort } from '../packages/server/src/matchmaking/jokerTables'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'

function makeTable() {
  const charges: Parameters<NinesPort['startNines']>[] = []
  const refunds: string[] = []
  const decisions: Parameters<NinesPort['finishNines']>[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tables = new JokerTables({
    timing: { trickMs: 1 },
    coins: {
      async startNines(...params) {
        charges.push(params)
        await gate
      },
      async finishNines(...params) {
        decisions.push(params)
      },
      async voidNines(id) {
        refunds.push(id)
      },
    },
    rateLimit: () => true,
  })
  function client(id: string, guest = false) {
    const socket = Object.assign(new EventEmitter(), {
      connected: true,
      data: { userId: id, username: id, isGuest: guest },
      state: null as JokerView | null,
      errors: [] as string[],
      quote: 0,
    })
    socket.on('joker:state', (state) => {
      socket.state = state
    })
    socket.on('joker:error', (message) => socket.errors.push(message))
    socket.on('joker:quote', (offer) => {
      socket.quote = offer.fee
    })
    tables.register(socket as unknown as MatchmakingSocket, () => false)
    return socket
  }
  return { tables, client, charges, refunds, decisions, release }
}

async function check() {
  const { tables, client, charges, refunds, decisions, release } = makeTable()
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => client(id))
  const paid = { kind: 'public', format: 'tournament', fee: 1 }
  const guest = client('guest', true)
  guest.emit('joker:enter', paid)
  assert.match(guest.errors[0], /Sign in/)
  for (const fee of [-1, 0.5, '1', 10001, 2]) a.emit('joker:enter', { ...paid, fee })
  assert.equal(a.errors.length, 5)
  a.emit('joker:enter', { ...paid, format: 'quick' })
  assert.equal(a.errors.length, 6)
  console.log('PASS only signed-in accounts and valid Nines fees')
  a.emit('joker:enter', paid)
  guest.emit('joker:enter', { kind: 'public', format: 'tournament' })
  assert.notEqual(a.state?.id, guest.state?.id)
  a.emit('joker:leave', { id: a.state!.id })
  assert.equal(charges.length, 0)
  console.log('PASS public free and paid queues are isolated and cancellation is free')
  a.emit('joker:enter', { ...paid, kind: 'create', fee: 11 })
  const code = a.state!.code
  b.emit('joker:enter', { kind: 'join', code })
  assert.equal(b.quote, 11)
  b.emit('joker:enter', { kind: 'join', code, fee: 10 })
  assert.equal(b.state, null)
  assert.equal(a.state!.players.length, 1)
  console.log('PASS private invitations require the exact quoted fee')
  const join = { kind: 'join', code, fee: 11 }
  for (const player of [b, c]) player.emit('joker:enter', join)
  assert.equal(charges.length, 0)
  d.emit('joker:enter', join)
  assert.equal(charges.length, 1)
  assert.equal(charges[0][2], 11)
  assert.equal(charges[0][3], true)
  assert.equal(d.state!.game, null)
  d.emit('joker:enter', { kind: 'resume' })
  assert.equal(charges.length, 1)
  release()
  await setImmediate()
  assert.equal(a.state!.coins?.state, 'active')
  assert.deepEqual(a.state!.game?.schedule, [9, 9, 9, 9])
  console.log('PASS exactly one debit request at four seats and no cards before confirmation')
  const id = a.state!.id
  // Finish a hand before all four leave so an unscored void cannot satisfy this check.
  const players = [a, b, c, d]
  for (let step = 0; a.state!.game!.history.length === 0; step++) {
    assert.ok(step < 100)
    if (a.state!.game!.phase === 'trick') {
      await wait(3)
      continue
    }
    const actor = players.find((p) => p.state!.game!.turn === 0)!
    const { revision, game } = actor.state!
    assert.ok(game)
    const next = bot({ ...game, hands: [game.hand, [], [], []], seed: 0 })
    const last = next.trick.at(-1)
    actor.emit(
      'joker:move',
      game.phase === 'bid'
        ? { id, revision, kind: 'bid', amount: next.bids[0] }
        : { id, revision, kind: 'play', card: last!.card, call: last!.call, suit: last!.suit },
    )
    assert.equal(actor.state!.revision, revision + 1)
  }
  const expected = players.map((p) => ({ userId: p.data.userId, score: p.state!.game!.scores[0], forfeited: true }))
  assert.ok(expected.some((p) => p.score > 0))
  for (const player of players) player.emit('joker:leave', { id })
  assert.equal(decisions.length, 1)
  assert.equal(decisions[0][0], id)
  assert.deepEqual(
    decisions[0][1],
    charges[0][1].map((user) => expected.find((p) => p.userId === user)),
  )
  assert.deepEqual(refunds, [])
  tables.close()
  console.log('PASS all forfeits submit one scored decision for refund with all four forfeits')
  const delayed = makeTable()
  const group = ['a', 'b', 'c', 'd'].map((id) => delayed.client(id))
  group.forEach((p) => p.emit('joker:enter', paid))
  const key = group[0].state!.id
  group[3].connected = false
  group[3].emit('disconnect')
  delayed.release()
  await setImmediate()
  assert.equal(group[0].state, null)
  assert.deepEqual(delayed.refunds, [key])
  delayed.tables.close()
  console.log('PASS disconnect during admission returns any charges and prevents a deal')
}
void check().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
