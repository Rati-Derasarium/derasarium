import assert from 'node:assert/strict'
import { bot, type State } from '../games/georgian-joker/rules'
import type { JokerView, JokerMove } from '@derasarium/shared'
import type { JokerTables } from '../packages/server/src/matchmaking/jokerTables'
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth'

export class ManualClock {
  private time = 0
  private jobs = new Map<number, { at: number; action: () => void }>()
  private id = 0

  now = () => this.time

  after = (ms: number, action: () => void) => {
    const id = ++this.id
    this.jobs.set(id, { at: this.time + ms, action })
    return () => {
      this.jobs.delete(id)
    }
  }

  advance(ms: number): void {
    const until = this.time + ms
    for (;;) {
      const first = [...this.jobs.entries()].sort(([, a], [, b]) => a.at - b.at)[0]
      if (!first || first[1].at > until) break
      const [id, { at, action }] = first
      this.jobs.delete(id)
      this.time = at
      action()
    }
    this.time = until
  }

  next(): void {
    assert.ok(this.jobs.size, 'expected a table timer')
    this.advance(Math.min(...[...this.jobs.values()].map(({ at }) => at)) - this.time)
  }

  get pending(): number {
    return this.jobs.size
  }
}

export class Client {
  state: JokerView | null | undefined
  errors: string[] = []
  connected = true
  private handlers = new Map<string, (payload?: unknown) => void>()

  constructor(
    readonly name: string,
    runtime: JokerTables,
    busy = () => false,
  ) {
    const client = this
    runtime.register(
      {
        disconnect() {
          client.disconnect()
        },
        get connected() {
          return client.connected
        },
        data: { userId: name, username: name, isGuest: false },
        on(event: string, handler: (payload?: unknown) => void) {
          client.handlers.set(event, handler)
        },
        emit(event: string, payload: unknown) {
          if (event === 'joker:state') client.state = structuredClone(payload) as JokerView | null
          if (event === 'joker:error') client.errors.push(payload as string)
        },
      } as unknown as MatchmakingSocket,
      busy,
    )
  }

  send(event: string, payload?: unknown): void {
    const handler = this.handlers.get(event)
    assert.ok(handler)
    handler(payload)
  }

  enter(payload: unknown): void {
    this.send('joker:enter', payload)
  }
  move(payload: unknown): void {
    this.send('joker:move', payload)
  }
  leave(id = this.view.id): void {
    this.send('joker:leave', { id })
  }
  disconnect(): void {
    this.connected = false
    this.send('disconnect')
  }

  get view(): JokerView {
    assert.ok(this.state, this.name + ' has no active view')
    return this.state
  }

  get game(): NonNullable<JokerView['game']> {
    assert.ok(this.view.game)
    return this.view.game
  }
}

export function getMove(client: Client): JokerMove {
  const state: State = { ...client.game, hands: [client.game.hand, [], [], []], seed: 0 }
  assert.equal(state.turn, 0)
  const next = bot(state)
  const base = { id: client.view.id, revision: client.view.revision }
  if (state.phase === 'bid') return { ...base, kind: 'bid', amount: next.bids[0] }
  assert.equal(state.phase, 'play')
  const last = next.trick.at(-1)!
  return { ...base, kind: 'play', card: last.card, call: last.call, suit: last.suit }
}
