import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { advance, bot } from '../games/georgian-joker/rules'
import type { JokerFormat } from '@derasarium/shared'
import { JokerTables, type NinesPort } from '../packages/server/src/matchmaking/jokerTables'
import {
  checkCheckpoint,
  type JokerCheckpoint,
  type JokerPersistence,
} from '../packages/server/src/matchmaking/jokerCheckpoint'
import { Client, ManualClock, getMove } from './joker-table-fixture'

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
let passed = 0
function pass(label: string) {
  passed++
  console.log('PASS ' + label)
}
class Store implements JokerPersistence {
  row?: JokerCheckpoint
  beforeSave?: () => Promise<void>
  afterSave?: () => Promise<void>
  async claim() {
    return this.row ? [clone(this.row)] : []
  }
  async insert(row: JokerCheckpoint) {
    this.row = clone(row)
  }
  async save(row: JokerCheckpoint) {
    await this.beforeSave?.()
    this.row = clone(row)
    await this.afterSave?.()
  }
  async remove(id: string) {
    assert.equal(this.row?.id, id)
    this.row = undefined
  }
}

function fixture(store: Store, coins?: NinesPort) {
  const clock = new ManualClock()
  const runtime = new JokerTables({ clock, store, coins, rateLimit: () => true, randomIndex: (max) => max - 1 })
  const clients = ['Alice', 'Bob', 'Cara', 'Dino'].map((name) => new Client(name, runtime))
  return { clock, runtime, clients }
}
const resume = (c: Client) => c.enter({ kind: 'resume' })
async function start(format: JokerFormat, coins?: NinesPort) {
  const store = new Store()
  const initial = fixture(store, coins)
  await initial.runtime.restore()
  const { clients } = initial
  const fee = coins ? 7 : 0
  clients[0].enter({ kind: 'create', format, fee })
  const code = clients[0].view.code
  for (const p of clients.slice(1)) p.enter({ kind: 'join', code, fee })
  assert.ok(!clients[0].view.game)
  await flush()
  assert.equal(clients[0].game.phase, 'bid')
  return { store, ...initial }
}

async function test() {
  {
    const { store } = await start('quick')
    const { clock, runtime, clients } = fixture(store)
    let listen!: () => void
    await runtime.restore((arm) => {
      listen = arm
    })
    // Simulate a ten minute orphan-recovery pass before HTTP can accept clients.
    clock.advance(600000)
    await flush()
    assert.equal(clock.pending, 0)
    assert.ok(clients.every((c) => runtime.busy(c.name)))
    listen()
    resume(clients[0])
    assert.equal(clients[0].view.rejoiningMs, 120000)
    clock.advance(119999)
    clients.slice(1).forEach(resume)
    assert.equal(clients[0].view.rejoiningMs, undefined)
    assert.ok(clients[0].view.players.every((p) => !p.forfeited))
    pass('a delayed HTTP listener consumes none of the restart grace')
  }
  for (const format of ['quick', 'classic', 'nines', 'tournament'] as const) {
    const { store, clients, clock, runtime } = await start(format)
    for (let i = 0; i < 6; i++) {
      const p = clients.find((c) => !c.game.turn)!
      const before = p.view.revision
      p.move(getMove(p))
      assert.equal(p.view.revision, before)
      await flush()
      assert.equal(p.view.revision, before + 1)
    }
    const prior = clients.map((p) => clone(p.game))
    assert.equal(prior[0].trick.length, 2)
    if (format === 'classic') {
      clock.advance(4321)
      await runtime.close()
      assert.equal(clock.pending, 0)
      assert.ok(clients.every((c) => c.state?.game))
    }
    const next = fixture(store)
    await next.runtime.restore()
    assert.ok(clients.every((c) => next.runtime.busy(c.name)))
    const outsider = new Client('Eve', next.runtime)
    resume(outsider)
    assert.equal(outsider.state, null)
    const current = prior.findIndex((v) => !v.turn)
    const returning = next.clients.filter((_, i) => i !== (current + 1) % 4)
    returning.forEach(resume)
    const acting = next.clients[current]
    assert.equal(acting.view.rejoiningMs, 120000)
    acting.move(getMove(acting))
    assert.equal(acting.errors.length, 1)
    next.clock.advance(119999)
    resume(next.clients[(current + 1) % 4])
    for (const [i, c] of next.clients.entries()) {
      assert.deepEqual(clone(c.game), prior[i])
      assert.equal(c.view.rejoiningMs, undefined)
      assert.equal(c.view.code, clients[i].view.code)
      assert.equal(c.view.remainingMs, format === 'classic' ? 25679 : 30000)
      assert.ok(!('hands' in c.game || 'seed' in c.game))
    }
    acting.move(getMove(acting))
    await flush()
    assert.equal(acting.game.trick.length, 3)
    await next.runtime.close()
    pass(format + ' restores all four private views, sealed seats, exact partial trick and clock')
  }
  {
    const { store, clients, runtime } = await start('quick')
    let unlock!: () => void
    store.beforeSave = () =>
      new Promise<void>((resolve) => {
        unlock = resolve
      })
    const p = clients.find((c) => !c.game.turn)!
    const move = getMove(p)
    const before = p.view.revision
    p.move(move)
    p.move(move)
    const replacement = new Client(p.name, runtime)
    resume(replacement)
    assert.equal(replacement.state, undefined)
    assert.equal(p.view.revision, before)
    unlock()
    await flush()
    assert.equal(replacement.game.bids.filter((n) => n >= 0).length, 1)
    assert.equal(p.state, null)
    store.beforeSave = async () => {
      throw Error('JOKER_STORE_OWNERSHIP_LOST')
    }
    const current = clients.find((c) => c.state && !c.game.turn)!
    current.move(getMove(current))
    await flush()
    assert.equal(current.connected, false)
    assert.equal(runtime.busy(current.name), false)
    assert.equal(store.row!.game.bids.filter((n) => n >= 0).length, 1)
    pass('uncommitted actions cannot leak or advance twice, and superseded writers retire')
  }
  {
    const { store, clients, clock } = await start('nines')
    const turn = clients.find((c) => !c.game.turn)!
    clock.next()
    await flush()
    assert.equal(store.row!.seats.find((s) => s.name === turn.name)?.timeouts, 1)
    clients[0].leave()
    await flush()
    const next = fixture(store)
    await next.runtime.restore()
    next.clients.slice(0, 3).forEach(resume)
    assert.equal(next.clients[0].state, null)
    next.clock.advance(120000)
    await flush()
    assert.equal(next.clients[1].view.rejoiningMs, undefined)
    assert.equal(next.clients[1].view.players.filter((s) => s.forfeited).length, 2)
    assert.equal(next.runtime.busy('Dino'), false)
    pass('timeouts survive, departed players stay out, and missing seats forfeit only after rejoin grace')
  }
  {
    let charges = 0
    const decisions: Parameters<NinesPort['finishNines']>[1][] = []
    const coins: NinesPort = {
      async startNines(...args) {
        charges++
        await args[4]!(null!)
      },
      async voidNines() {
        assert.fail('unexpected refund')
      },
      async finishNines(_id, results) {
        decisions.push(results)
      },
    }
    const { store, runtime } = await start('tournament', coins)
    await runtime.close()
    const snapshot = clone(store.row!)
    let state = snapshot.game
    const phases = new Set<string>()
    for (;;) {
      snapshot.game = state
      checkCheckpoint(snapshot)
      phases.add(state.phase)
      if (state.phase === 'over') break
      state = state.phase === 'score' || state.phase === 'trick' ? advance(state) : bot(state)
    }
    assert.equal(phases.size, 5)
    const next = fixture(store, coins)
    await next.runtime.restore()
    next.clock.advance(120000)
    await flush()
    assert.equal(charges, 1)
    assert.equal(decisions.length, 1)
    assert.ok(decisions[0].every((s) => s.forfeited))
    assert.equal(store.row, undefined)
    pass('unclaimed paid game records one all-forfeited decision without a second capture')
    for (const paid of [false, true]) {
      const results = new Store()
      results.row = {
        ...snapshot,
        game: { ...state, phase: 'score' },
        remainingMs: 5000,
        coins: paid ? snapshot.coins : undefined,
      }
      const port = paid ? coins : undefined
      const old = fixture(results, port)
      await old.runtime.restore()
      old.clients.forEach(resume)
      let release!: () => void
      results.afterSave = () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
      old.clock.next()
      await flush()
      assert.equal(results.row!.game.phase, 'over')
      assert.equal(old.clients[0].game.phase, 'score')
      // The process dies between the durable commit and the first result packet.
      const drain = old.runtime.close()
      results.afterSave = undefined
      release()
      await drain
      assert.equal(old.clients[0].game.phase, 'score')
      const terminal = fixture(results, port)
      await terminal.runtime.restore()
      await flush()
      terminal.clients.forEach(resume)
      assert.equal(terminal.runtime.busy('Bob'), false)
      assert.ok(
        terminal.clients.every(
          (c) => c.game.phase === 'over' && c.game.history.length === 4 && c.view.winners.length > 0,
        ),
      )
      assert.deepEqual(terminal.clients[0].game.scores, state.scores)
      assert.equal(terminal.clients[0].view.remainingMs, 180000)
      if (paid) {
        assert.equal(charges, 1)
        assert.equal(decisions.length, 2)
        assert.deepEqual(
          decisions[1].map((s) => s.score),
          state.scores,
        )
        assert.ok(['settled', 'refunded'].includes(terminal.clients[0].view.coins!.state))
      }
      terminal.clock.advance(30000)
      // Freeze the write. A crash here must leave the unacknowledged result resumable.
      let commit!: () => void
      results.beforeSave = () =>
        new Promise<void>((resolve) => {
          commit = resolve
        })
      terminal.clients[1].leave()
      await flush()
      assert.equal(terminal.clients[1].state?.game?.phase, 'over', 'dismissal acknowledged before commit')
      const before = new Store()
      before.row = clone(results.row!)
      const interrupted = fixture(before, port)
      await interrupted.runtime.restore()
      resume(interrupted.clients[1])
      assert.equal(interrupted.clients[1].game.phase, 'over')
      results.beforeSave = undefined
      commit()
      await flush()
      assert.equal(terminal.clients[1].state, null)
      // Restore directly from the acknowledged write. No graceful shutdown save.
      const again = fixture(results, port)
      await again.runtime.restore()
      await flush()
      again.clients.forEach(resume)
      assert.equal(again.clients[1].state, null)
      assert.equal(again.clients[0].view.remainingMs, 150000)
      pass((paid ? 'paid' : 'free') + ' dismissal survives a crash exactly when acknowledged')
      results.beforeSave = () =>
        new Promise<void>((resolve) => {
          commit = resolve
        })
      again.clients[2].enter({ kind: 'public', format: 'quick' })
      await flush()
      assert.equal(again.clients[2].state?.game?.phase, 'over', 'new table published before releasing the old seat')
      results.beforeSave = undefined
      commit()
      await flush()
      assert.equal(again.clients[2].view.format, 'quick')
      assert.equal(again.clients[2].view.game, null)
      assert.ok(results.row!.seats[2].released)
      pass((paid ? 'paid' : 'free') + ' switching tables also waits for the saved result release')
      const secondTab = new Client(again.clients[3].name, again.runtime)
      secondTab.enter({ kind: 'public', format: 'quick' })
      assert.equal(again.clients[3].game.phase, 'over')
      await flush()
      assert.equal(again.clients[3].state === null, true, 'old tab still shows the released result')
      assert.equal(secondTab.view.id, again.clients[2].view.id)
      pass((paid ? 'paid' : 'free') + ' a table switch clears the original result tab after commit')

      const raceStore = new Store()
      raceStore.row = clone(results.row!)
      const race = fixture(raceStore, port)
      await race.runtime.restore()
      const viewer = race.clients[0]
      resume(viewer)
      const host = new Client('Another host', race.runtime)
      host.enter({ kind: 'create', format: 'quick' })
      raceStore.beforeSave = () =>
        new Promise<void>((resolve) => {
          commit = resolve
        })
      viewer.enter({ kind: 'join', code: host.view.code })
      assert.equal(viewer.game.phase, 'over')
      host.leave()
      commit()
      await flush()
      assert.equal(viewer.state === null, true, 'closed destination left a stale scorecard')
      assert.match(viewer.errors.at(-1)!, /unavailable or full/)
      assert.equal(raceStore.row, undefined)
      pass((paid ? 'paid' : 'free') + ' a closed destination returns the result viewer to the lobby')
      again.clock.advance(149999)
      assert.ok(results.row)
      again.clock.advance(1)
      await flush()
      assert.equal(results.row, undefined)
      assert.equal(again.clients[0].state, null)
      pass(
        (paid ? 'paid' : 'free') +
          ' final commit survives before broadcast, retains standings and expires after three minutes',
      )
    }
    store.row = { ...snapshot, version: 2 as 1 }
    await assert.rejects(fixture(store, coins).runtime.restore(), /Invalid Joker checkpoint/)
    pass('incompatible checkpoint stops restoration')
  }
  console.log('Joker restart check: ' + passed + ' passed, 0 failed')
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
