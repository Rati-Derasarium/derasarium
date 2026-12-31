import assert from 'node:assert/strict'
import { advance, bot, newGame } from '../games/georgian-joker/rules'
import { mulberry32, type JokerFormat } from '@derasarium/shared'
import { JokerTables } from '../packages/server/src/matchmaking/jokerTables'
import {Client,ManualClock,getMove} from './joker-table-fixture'

let passed = 0
let failed = 0
function check(label: string, run: () => void) {
  try {
    run()
    console.log('PASS ' + label)
    passed++
  } catch (error) {
    console.error('FAIL ' + label, error)
    failed++
  }
}

const timing = {
  waitingMs: 5_000, privateGraceMs: 60, reconnectMs: 120, turnMs: 40,
  standInMs: 3, trickMs: 5, scoreMs: 8, resultMs: 70,
}
function fixture(randomIndex = (limit: number) => limit - 1) {
  const clock = new ManualClock()
  const runtime = new JokerTables({ clock, timing, randomIndex, rateLimit: () => true })
  const clients = ['Alice', 'Bob', 'Cara', 'Dino'].map((name) => new Client(name, runtime))
  return { clock, runtime, clients }
}

function joinPublic(clients: Client[], format: JokerFormat): void {
  for (const client of clients) client.enter({ kind: 'public', format })
}

function runGame(clients: Client[], clock: ManualClock, watch: Client, skip?: Client): void {
  for (let steps = 0; watch.game.phase !== 'over'; steps++) {
    assert.ok(steps < 1_000, 'table stalled')
    const { game } = watch
    const active = clients.find((client) => client !== skip && client.connected &&
      client.state?.id === watch.view.id && client.state.players[0].name === watch.view.players[game.turn].name)
    if (active && (game.phase === 'bid' || game.phase === 'play')) {
      const revision = watch.view.revision
      active.move(getMove(active))
      assert.equal(watch.view.revision, revision + 1)
    } else {
      clock.next()
    }
  }
}

check('Online shuffling supplies an unbiased index per swap for every deal', () => {
  const bounds: number[] = []
  const randomIndex = (limit: number) => {
    bounds.push(limit)
    return 0
  }
  let state = newGame(0, 'nines', false, randomIndex)
  for (let steps = 0; state.phase !== 'over'; steps++) {
    assert.ok(steps < 200)
    state = state.phase === 'trick' || state.phase === 'score' ? advance(state, randomIndex) : bot(state)
  }
  const handBounds = Array.from({ length: 35 }, (_, index) => 36 - index)
  assert.deepEqual(bounds, Array.from({ length: 4 }, () => handBounds).flat())
  assert.ok(!JSON.stringify(state).includes('randomIndex'))
})

check('Public FIFO separates formats and drops disconnected waiters without duplicate seats', () => {
  const { runtime, clients: [alice, bob, cara, dino] } = fixture()
  const copy = new Client('Alice', runtime)
  const offFormat = new Client('Other', runtime)
  const next = new Client('Next', runtime)
  const replacement = new Client('Replacement', runtime)
  joinPublic([alice, bob], 'quick')
  joinPublic([copy], 'quick')
  assert.match(copy.errors.at(-1)!, /current Joker table/)
  assert.equal(alice.view.players.length, 2)
  joinPublic([offFormat], 'classic')
  bob.disconnect()
  joinPublic([cara, dino], 'quick')
  assert.equal(alice.view.game, null)
  joinPublic([replacement], 'quick')
  assert.deepEqual(alice.view.players.map(({ name }) => name), ['Alice', 'Cara', 'Dino', 'Replacement'])
  assert.equal(offFormat.view.game, null)
  assert.equal(runtime.busy('Bob'), false)
  assert.equal(runtime.busy('Alice'), true)
  joinPublic([next], 'quick')
  assert.notEqual(next.view.id, alice.view.id)
  assert.equal(next.view.game, null)
  runtime.close()
})

check('Private codes auto-seat creators, accept lowercase and start with four connected players only', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  alice.enter({ kind: 'create', format: 'tournament' })
  const { code } = alice.view
  assert.match(code!, /^[0-9A-F]{12}$/)
  assert.deepEqual(alice.view.players.map(({ name }) => name), ['Alice'])
  alice.disconnect()
  const request = { kind: 'join', code: ' ' + code!.toLowerCase() + ' ' }
  for (const client of [bob, cara, dino]) client.enter(request)
  assert.equal(bob.view.players.length, 4)
  assert.equal(bob.view.game, null)
  assert.equal(bob.view.players[3].connected, false)
  const guest = new Client('Guest', runtime)
  guest.enter(request)
  assert.match(guest.errors.at(-1)!, /unavailable or full/)
  clock.advance(timing.privateGraceMs - 1)
  const resumed = new Client('Alice', runtime)
  resumed.enter({ kind: 'resume' })
  assert.equal(resumed.view.code, code)
  assert.equal(resumed.game.phase, 'bid')
  assert.ok(resumed.view.players.every(({ connected }) => connected))
  assert.deepEqual(resumed.game.schedule, [9, 9, 9, 9])
  runtime.close()
})

check('Private and public waiting expirations clean up invitations, memberships and timers', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  alice.enter({ kind: 'create', format: 'quick' })
  const { code } = alice.view
  bob.enter({ kind: 'join', code })
  alice.disconnect()
  clock.advance(timing.privateGraceMs)
  assert.equal(runtime.busy('Alice'), false)
  assert.deepEqual(bob.view.players.map(({ name }) => name), ['Bob'])
  const gone = new Client('Alice', runtime)
  gone.enter({ kind: 'resume' })
  assert.equal(gone.state, null)
  joinPublic([cara], 'quick')
  clock.advance(timing.waitingMs)
  assert.equal(bob.state, null)
  assert.equal(cara.state, null)
  assert.match(bob.errors.at(-1)!, /expired/)
  dino.enter({ kind: 'join', code })
  assert.match(dino.errors.at(-1)!, /unavailable or full/)
  assert.equal(clock.pending, 0)
  assert.equal(runtime.busy('Bob'), false)
  assert.equal(runtime.busy('Cara'), false)
  runtime.close()
})

check('Outside busy state blocks fresh tables without changing waiting membership', () => {
  const { runtime, clients: [alice] } = fixture()
  let inOtherMatch = true
  const busy = new Client('Busy', runtime, () => inOtherMatch)
  joinPublic([busy, alice], 'quick')
  assert.match(busy.errors.at(-1)!, /other match/)
  assert.equal(runtime.busy('Busy'), false)
  assert.equal(alice.view.players.length, 1)
  inOtherMatch = false
  joinPublic([busy], 'quick')
  assert.equal(alice.view.players.length, 2)
  runtime.close()
})

check('Game views show only the viewer hand and rotate all public seat indices', () => {
  const { runtime, clients } = fixture()
  joinPublic(clients, 'nines')
  assert.deepEqual(clients.map((client) => client.game.turn), [0, 3, 2, 1])
  assert.deepEqual(clients.map((client) => client.game.dealer), [3, 2, 1, 0])
  const cards = clients.flatMap((client) => client.game.hand.map(({ suit, rank }) => suit + rank))
  assert.equal(new Set(cards).size, 36)
  for (const client of clients) {
    assert.deepEqual(Object.keys(client.game).sort(), [
      'bids', 'choose', 'counts', 'dealer', 'hand', 'history', 'index', 'indicator',
      'phase', 'schedule', 'scores', 'size', 'trick', 'trump', 'turn', 'won',
    ])
    assert.deepEqual(Object.keys(client.view.players[0]).sort(), ['connected', 'forfeited', 'name'])
    assert.equal(client.view.players[0].name, client.name)
    assert.deepEqual(client.game.counts, [9, 9, 9, 9])
    const dealer = clients.find(({ name }) => name === client.view.players[client.game.dealer].name)!
    assert.ok(dealer.game.hand.some(({ suit, rank }) => suit === client.game.indicator?.suit && rank === client.game.indicator?.rank))
  }
  for (const client of clients) client.move(getMove(client))
  clients[0].move(getMove(clients[0]))
  assert.deepEqual(clients.map((client) => client.game.trick[0].seat), [0, 3, 2, 1])
  assert.deepEqual(clients[2].game.counts, [9, 9, 8, 9])
  runtime.close()
})

check('Rejects malformed, stale, illegal and out-of-turn packets without mutating hands or turns', () => {
  const { runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'quick')
  const snapshot = alice.view
  const valid = getMove(alice)
  const observer = new Client('Observer', runtime)
  for (const packet of [null, { ...valid, revision: NaN }, { ...valid, amount: 1.5 },
    { ...valid, id: '0'.repeat(36) }, { ...valid, revision: valid.revision - 1 },
    { ...valid, amount: 6 }, { ...valid, kind: 'play', card: null }, { ...valid, kind: 'joker' }]) alice.move(packet)
  bob.move(valid)
  observer.move(valid)
  bob.leave('0'.repeat(36))
  assert.equal(alice.errors.length, 8)
  assert.match(bob.errors.at(-1)!, /turn/)
  assert.match(observer.errors.at(-1)!, /inactive/)
  assert.deepEqual(alice.view, snapshot)
  alice.move(valid)
  const moved = alice.view
  assert.equal(moved.revision, snapshot.revision + 1)
  alice.move(valid)
  assert.match(alice.errors.at(-1)!, /out of date/)
  assert.deepEqual(alice.view, moved)
  runtime.close()
})

check('Reconnect is explicit and seat takeover preserves the deadline while revoking the old transport', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'quick')
  const oldMove = getMove(alice)
  clock.advance(10)
  const replacement = new Client('Alice', runtime)
  assert.equal(replacement.state, undefined)
  replacement.move(oldMove)
  assert.match(replacement.errors.at(-1)!, /inactive/)
  replacement.enter({ kind: 'resume' })
  assert.equal(replacement.view.remainingMs, timing.turnMs - 10)
  assert.equal(alice.state, null)
  assert.match(alice.errors.at(-1)!, /another connection/)
  const revision = replacement.view.revision
  alice.move({ ...oldMove, revision })
  alice.leave(replacement.view.id)
  alice.enter({ kind: 'resume' })
  alice.disconnect()
  assert.equal(replacement.view.revision, revision)
  assert.equal(bob.view.players[3].connected, true)
  replacement.move(getMove(replacement))
  assert.equal(bob.game.turn, 0)
  runtime.close()
})

check('A disconnected active seat can resume during grace even after the bot takes one legal turn', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'quick')
  const original = alice.view
  alice.disconnect()
  assert.equal(bob.view.players[3].connected, false)
  clock.advance(timing.turnMs)
  assert.equal(bob.game.turn, 0)
  assert.notEqual(bob.game.bids[3], -1)
  const reconnect = new Client('Alice', runtime)
  reconnect.enter({ kind: 'resume' })
  assert.equal(reconnect.view.id, original.id)
  assert.deepEqual(reconnect.game.hand, original.game!.hand)
  assert.equal(reconnect.view.players[0].forfeited, false)
  clock.advance(timing.reconnectMs)
  assert.equal(runtime.busy('Alice'), true)
  assert.equal(reconnect.view.players[0].forfeited, false)
  runtime.close()
})

check('Prolonged disconnect permanently forfeits the seat and a later result cannot clear the new table', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'nines')
  const previous = alice.view.id
  alice.disconnect()
  clock.advance(timing.reconnectMs)
  const resumed = new Client('Alice', runtime)
  resumed.enter({ kind: 'resume' })
  assert.equal(resumed.state, null)
  assert.equal(bob.view.players[3].forfeited, true)
  resumed.enter({ kind: 'create', format: 'quick' })
  resumed.leave(previous)
  const newTable = resumed.view.id
  runGame([bob, cara, dino], clock, bob)
  clock.advance(timing.resultMs)
  assert.equal(resumed.view.id, newTable)
  assert.equal(runtime.busy('Alice'), true)
  runtime.close()
})

check('Connected players forfeit on their third consecutive missed turn and stand-ins keep the table moving', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'quick')
  let misses = 0
  for (let steps = 0; alice.state; steps++) {
    assert.ok(steps < 50)
    if (alice.game.phase !== 'bid' && alice.game.phase !== 'play') {
      clock.next()
    } else if (alice.game.turn === 0) {
      misses++
      clock.advance(timing.turnMs)
      assert.equal(alice.state === null, misses === 3)
    } else {
      const active = [bob, cara, dino].find((client) => client.game.turn === 0)!
      active.move(getMove(active))
    }
  }
  assert.equal(misses, 3)
  assert.match(alice.errors.at(-1)!, /repeated turn timeouts/)
  assert.equal(bob.view.players[3].forfeited, true)
  runGame([bob, cara, dino], clock, bob)
  assert.ok(!bob.view.winners.includes(3))
  runtime.close()
})

check('Valid activity resets the missed-turn count and the all-forfeited table cleans up immediately', () => {
  const { clock, runtime, clients } = fixture()
  joinPublic(clients, 'quick')
  let missed = 0
  let recovered = false
  const alice = clients[0]
  for (let steps = 0; missed < 4; steps++) {
    assert.ok(steps < 60)
    if (alice.game.phase === 'bid' || alice.game.phase === 'play') {
      const active = clients.find((client) => client.game.turn === 0)!
      if (active === alice && missed === 2 && !recovered) {
        alice.move(getMove(alice))
        recovered = true
      } else if (active === alice) {
        clock.advance(timing.turnMs)
        missed++
      } else active.move(getMove(active))
    } else clock.next()
  }
  assert.equal(recovered, true)
  assert.ok(runtime.busy('Alice'))
  for (const client of clients) client.leave()
  assert.ok(clients.every((client) => client.state === null && !runtime.busy(client.name)))
  assert.equal(clock.pending, 0)
  runtime.close()
})

for (const [format, schedule] of [
  ['quick', [5, 6, 7, 8]],
  ['classic', [1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9, 8, 7, 6, 5, 4, 3, 2, 1, 9, 9, 9, 9]],
  ['nines', [9, 9, 9, 9]],
  ['tournament', [9, 9, 9, 9]],
] as const) {
  check('Completes ' + format + ' via legal four-player moves with rotated scoring and a fresh shuffle every hand', () => {
    const bounds: number[] = []
    const rng = mulberry32(2317)
    const { clock, runtime, clients } = fixture((limit) => {
      bounds.push(limit)
      return Math.floor(rng() * limit)
    })
    joinPublic(clients, format)
    const watch = clients[0]
    assert.deepEqual(watch.game.schedule, [...schedule])
    assert.ok(watch.game.indicator)
    runGame(clients, clock, watch)
    assert.deepEqual(bounds, [4, 3, 2, ...schedule.flatMap(() => Array.from({ length: 35 }, (_, i) => 36 - i))])
    assert.deepEqual(watch.game.history.map(({ size }) => size), [...schedule])
    assert.ok(watch.view.winners.length)
    for (const client of clients) {
      assert.equal(client.game.phase, 'over')
      assert.deepEqual(client.game.counts, [0, 0, 0, 0])
      const absolute = watch.view.players.findIndex(({ name }) => name === client.name)
      assert.equal(client.game.scores[0], watch.game.scores[absolute])
      for (const [index, row] of client.game.history.entries()) {
        const origin = watch.game.history[index]
        for (const key of ['bids', 'won', 'points', 'bonus'] as const) {
          assert.equal(row[key][0], origin[key][absolute])
        }
      }
      assert.deepEqual(client.view.winners.map((seat) => client.view.players[seat].name).sort(),
        watch.view.winners.map((seat) => watch.view.players[seat].name).sort())
      assert.equal(runtime.busy(client.name), false)
    }
    const id = watch.view.id
    watch.disconnect()
    const reconnect = new Client(watch.name, runtime)
    reconnect.enter({ kind: 'resume' })
    assert.equal(reconnect.view.id, id)
    assert.equal(reconnect.game.phase, 'over')
    clock.advance(timing.resultMs)
    assert.equal(reconnect.state, null)
    assert.equal(clock.pending, 0)
    runtime.close()
  })
}

check('Natural tournament ties share the win and a forfeiting player with the same score cannot win', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'tournament')
  alice.leave()
  assert.equal(alice.state, null)
  runGame([bob, cara, dino], clock, bob)
  assert.equal(new Set(bob.game.scores).size, 1)
  assert.deepEqual(bob.view.winners, [0, 1, 2])
  assert.equal(bob.view.players[3].forfeited, true)
  runtime.close()
})

check('The sole eligible human wins and can clear the retained result immediately', () => {
  const { clock, runtime, clients: [alice, bob, cara, dino] } = fixture()
  joinPublic([alice, bob, cara, dino], 'tournament')
  for (const client of [alice, bob, cara]) client.leave()
  runGame([dino], clock, dino)
  assert.deepEqual(dino.view.winners, [0])
  assert.deepEqual(dino.view.players.map(({ forfeited }) => forfeited), [false, true, true, true])
  assert.equal(clock.pending, 1)
  dino.leave()
  assert.equal(dino.state, null)
  assert.equal(clock.pending, 0)
  runtime.close()
})

check('Inter-trick playback and scoring use fixed server timers and reject player advancement', () => {
  const { clock, runtime, clients } = fixture()
  joinPublic(clients, 'quick')
  for (const client of clients) client.move(getMove(client))
  const observer = clients[0]
  for (let steps = 0; observer.game.phase !== 'score'; steps++) {
    assert.ok(steps < 40)
    const actor = clients.find((client) => client.game.turn === 0)!
    if (actor.game.phase === 'play') actor.move(getMove(actor))
    else {
      assert.equal(actor.game.phase, 'trick')
      const { id, revision } = actor.view
      actor.move({ id, revision, kind: 'advance' })
      assert.equal(actor.view.revision, revision)
      clock.advance(timing.trickMs - 1)
      assert.equal(actor.game.trick.length, 4)
      clock.advance(1)
    }
  }
  assert.equal(observer.game.index, 0)
  assert.equal(observer.game.history.length, 1)
  clock.advance(timing.scoreMs - 1)
  assert.equal(observer.game.phase, 'score')
  clock.advance(1)
  assert.equal(observer.game.phase, 'bid')
  assert.equal(observer.game.index, 1)
  runtime.close()
})

check('Event limits are keyed by user identity across connections and shutdown clears timers', () => {
  const clock = new ManualClock()
  const runtime = new JokerTables({ clock, timing })
  const sockets = Array.from({ length: 8 }, () => new Client('RateLimitedJokerCheck', runtime))
  for (const client of sockets) client.enter({ kind: 'resume' })
  assert.deepEqual(sockets.map(({ state }) => state), [null, null, null, null, null, null, undefined, undefined])
  const host = new Client('IndependentJokerCheck', runtime)
  host.enter({ kind: 'create', format: 'quick' })
  assert.ok(host.view.code)
  assert.equal(clock.pending, 1)
  runtime.close()
  runtime.close()
  assert.equal(host.state, null)
  assert.equal(runtime.busy(host.name), false)
  assert.equal(clock.pending, 0)
  joinPublic([host], 'quick')
  assert.equal(host.state, null)
})

console.log(`Joker table checks: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
