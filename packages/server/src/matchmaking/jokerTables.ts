import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { advance, bid, bot, newGame, play, type State, type Suit } from '@derasarium/games/georgian-joker/rules'
import { DEFAULT_COIN_ENTRY, PRIVATE_TOURNAMENT_MAX_ENTRY_COINS } from '@derasarium/shared'
import type { JokerEnter, JokerFormat, JokerGame, JokerMove, JokerView } from '@derasarium/shared'
import { checkCheckpoint, type JokerCheckpoint, type JokerPersistence } from './jokerCheckpoint'
import { checkSocketRateLimit } from '../utils/rateLimiter'
import type { MatchmakingSocket } from './socketAuth'

const SEAT_COUNT = 4
const TIMEOUT_LIMIT = 3
const RATE_WINDOW_MS = 10_000
const formats: readonly JokerFormat[] = ['quick', 'classic', 'nines', 'tournament']
const defaults = {
  waitingMs: 5 * 60_000,
  privateGraceMs: 12_000,
  rejoinMs: 120_000,
  reconnectMs: 60_000,
  turnMs: 30_000,
  standInMs: 350,
  trickMs: 1_500,
  scoreMs: 5_000,
  resultMs: 3 * 60_000,
}

type Cancel = () => void
type Clock = {
  now: () => number
  after: (ms: number, callback: () => void) => Cancel
}
export type NinesPort = Pick<
  typeof import('../competitions/ninesTournament'),
  'startNines' | 'finishNines' | 'voidNines'
>
type JokerOptions = {
  store?: JokerPersistence
  coins?: NinesPort
  clock?: Clock
  timing?: Partial<typeof defaults>
  randomIndex?: (maxExclusive: number) => number
  rateLimit?: typeof checkSocketRateLimit
}
const systemClock: Clock = {
  now: () => performance.now(),
  after(ms, callback) {
    const timer = setTimeout(callback, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}

type Seat = {
  userId: string
  name: string
  socket: MatchmakingSocket | null
  forfeited: boolean
  timeouts: number
  released?: boolean
  cancelGrace?: Cancel
}
type Table = {
  id: string
  code: string | null
  format: JokerFormat
  seats: Seat[]
  game: State | null
  revision: number
  deadline: number
  resultAt?: number
  pausedMs?: number
  pending?: Promise<void>
  queue?: Array<() => void>
  cancelTimer?: Cancel
  coins?: NonNullable<JokerView['coins']>
}

function record(payload: unknown): Record<string, unknown> | undefined {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : undefined
}

function isSuit(value: unknown): value is Suit {
  return value === 'S' || value === 'H' || value === 'D' || value === 'C'
}

function parseEnter(payload: unknown): JokerEnter | undefined {
  const value = record(payload)
  if (!value) return
  if (value.kind === 'resume') return { kind: 'resume' }
  const fee = value.fee ?? 0
  if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0 || fee > PRIVATE_TOURNAMENT_MAX_ENTRY_COINS)
    return
  if (value.kind === 'join' && typeof value.code === 'string' && value.code.length <= 32) {
    const code = value.code.trim().toUpperCase()
    if (/^[0-9A-F]{12}$/.test(code)) return { kind: 'join', code, fee }
  }
  if ((value.kind === 'public' || value.kind === 'create') && formats.includes(value.format as JokerFormat)) {
    if (fee && (value.format !== 'tournament' || (value.kind === 'public' && fee !== DEFAULT_COIN_ENTRY))) return
    return { kind: value.kind, format: value.format as JokerFormat, fee }
  }
}

function parseMove(payload: unknown): JokerMove | undefined {
  const value = record(payload)
  if (
    !value ||
    typeof value.id !== 'string' ||
    value.id.length !== 36 ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0
  )
    return
  const base = { id: value.id, revision: value.revision }
  if (value.kind === 'bid' && typeof value.amount === 'number' && Number.isInteger(value.amount)) {
    return { ...base, kind: 'bid', amount: value.amount }
  }
  if (value.kind !== 'play') return
  const card = record(value.card)
  if (!card || !isSuit(card.suit) || typeof card.rank !== 'number' || !Number.isInteger(card.rank)) return
  if (value.call !== undefined && value.call !== 'low' && value.call !== 'high') return
  if (value.suit !== undefined && !isSuit(value.suit)) return
  return {
    ...base,
    kind: 'play',
    card: { suit: card.suit, rank: card.rank },
    call: value.call,
    suit: value.suit,
  }
}

function forViewer(state: State, viewer: number): JokerGame {
  const ordered = <T>(values: T[]) => [...values.slice(viewer), ...values.slice(0, viewer)]
  const local = (seat: number) => (seat + SEAT_COUNT - viewer) % SEAT_COUNT
  return {
    hand: state.hands[viewer],
    counts: ordered(state.hands.map((hand) => hand.length)),
    dealer: local(state.dealer),
    turn: local(state.turn),
    phase: state.phase,
    trump: state.trump,
    indicator: state.indicator,
    bids: ordered(state.bids),
    won: ordered(state.won),
    trick: state.trick.map((entry) => ({ ...entry, seat: local(entry.seat) })),
    history: state.history.map((row) => ({
      size: row.size,
      bids: ordered(row.bids),
      won: ordered(row.won),
      points: ordered(row.points),
      bonus: ordered(row.bonus),
    })),
    scores: ordered(state.scores),
    size: state.size,
    index: state.index,
    schedule: state.schedule,
    choose: state.choose,
  }
}

/** The server owns the four hands. Only viewer-specific projections leave the table. */
export class JokerTables {
  private readonly tables = new Set<Table>()
  private readonly publicWaiting = new Map<string, Table>()
  private readonly privateWaiting = new Map<string, Table>()
  private readonly seatsByUser = new Map<string, { table: Table; seat: Seat }>()
  private readonly superseded = new WeakSet<MatchmakingSocket>()
  private readonly clock: Clock
  private readonly timing: typeof defaults
  private readonly randomIndex: NonNullable<JokerOptions['randomIndex']>
  private readonly rateLimit: typeof checkSocketRateLimit
  private closed = false
  private readonly store?: JokerPersistence
  private readonly coins?: NinesPort

  constructor(options: JokerOptions = {}) {
    this.store = options.store
    this.coins = options.coins
    this.clock = options.clock ?? systemClock
    this.timing = { ...defaults, ...options.timing }
    this.randomIndex = options.randomIndex ?? randomInt
    this.rateLimit = options.rateLimit ?? checkSocketRateLimit
  }

  busy(userId: string): boolean {
    const table = this.seatsByUser.get(userId)?.table
    return !!table && table.game?.phase !== 'over'
  }

  register(socket: MatchmakingSocket, busy: () => boolean): void {
    const allow = (event: string, limit: number) =>
      !this.closed &&
      socket.connected &&
      !this.superseded.has(socket) &&
      this.rateLimit(socket.data.userId, event, limit, RATE_WINDOW_MS)

    const dispatch = (action: () => void) => this.dispatch(this.seatsByUser.get(socket.data.userId)?.table, action)
    socket.on('joker:enter', (payload) => {
      if (allow('joker:enter', 6))
        dispatch(() => {
          if (socket.connected && !this.superseded.has(socket)) this.enter(socket, payload, busy)
        })
    })
    socket.on('joker:move', (payload) => {
      if (allow('joker:move', 32)) this.move(socket, payload)
    })
    socket.on('joker:leave', (payload) => {
      if (allow('joker:leave', 12)) dispatch(() => this.leave(socket, payload))
    })
    socket.on('disconnect', () => dispatch(() => this.disconnect(socket)))
  }

  private row(table: Table, game: State, remainingMs: number): JokerCheckpoint {
    return {
      version: 1,
      id: table.id,
      format: table.format,
      code: table.code,
      game,
      revision: table.revision + 1,
      remainingMs: Math.max(0, Math.ceil(remainingMs)),
      ...(table.resultAt !== undefined ? { resultAt: table.resultAt } : {}),
      seats: table.seats.map(({ userId, name, forfeited, timeouts, released }) => ({
        userId,
        name,
        forfeited,
        timeouts,
        ...(released ? { released } : {}),
      })),
      ...(table.coins
        ? {
            coins: {
              ...table.coins,
              state: game.phase === 'over' || table.seats.every((s) => s.forfeited) ? 'pending' : 'active',
            },
          }
        : {}),
    }
  }

  // Every callback that can change a seat or a deal goes through this per-table
  // barrier. In particular a request to resume cannot expose an uncommitted hand.
  private dispatch(table: Table | undefined, action: () => void) {
    if (this.closed) return
    if (table?.pending) {
      table.queue ??= []
      table.queue.push(action)
    } else action()
  }

  private persist(table: Table, write: () => Promise<void>, done: () => void, admission = false) {
    if (!this.store) {
      done()
      return
    }
    const flush = async () => {
      let announced = false
      while (!this.closed) {
        try {
          await write()
          break
        } catch (err) {
          const code = (err as Error)?.message
          if (code === 'JOKER_STORE_OWNERSHIP_LOST' || code === 'JOKER_CHECKPOINT_CONFLICT') {
            this.retire(table)
            return
          }
          if (
            admission &&
            [
              'ACCOUNT_INACTIVE',
              'RISK_REVIEW_REQUIRED',
              'TOURNAMENT_DISABLED',
              'INVALID_ENTRY_FEE',
              'INVALID_NINES_ENTRANTS',
              'INSUFFICIENT_FUNDS',
              'NINES_PLAYER_BUSY',
              'NINES_START_CONFLICT',
            ].includes(code)
          ) {
            this.rejectEntry(table, code)
            return
          }
          if (!announced) {
            for (const seat of table.seats)
              seat.socket?.emit('joker:error', 'Saving interrupted. Play is paused while the table reconnects.')
            announced = true
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 1000).unref())
        }
      }
      if (!this.closed && this.tables.has(table)) done()
    }
    table.pending = flush().finally(() => {
      table.pending = undefined
      while (table.queue?.length && !table.pending && !this.closed && this.tables.has(table)) table.queue.shift()!()
    })
  }

  private retire(table: Table) {
    // A replacement API owns the deal. Do not emit a null view, settle, or
    // discard the browser's resume flag when this process goes away.
    table.cancelTimer?.()
    this.removeFromWaiting(table)
    this.tables.delete(table)
    for (const seat of table.seats) {
      const socket = this.releaseSeat(table, seat, false)
      if (!this.closed) socket?.disconnect(true)
    }
  }

  async restore(whenListening: (start: () => void) => void = (start) => start()): Promise<void> {
    if (!this.store) return
    const rows = await this.store.claim()
    if (this.closed) return
    const active = new Set<string>()
    for (const row of rows) {
      checkCheckpoint(row)
      if (row.game.phase === 'over') continue
      for (const seat of row.seats) {
        if (seat.forfeited) continue
        if (active.has(seat.userId)) throw Error('Duplicate active Joker seat')
        active.add(seat.userId)
      }
    }
    // An active seat always wins over a previous result. If the same user has
    // two results awaiting cleanup, only the latest one can be resumed.
    const timers: Array<() => void> = []
    for (const row of rows.sort((a, b) => (b.resultAt ?? 0) - (a.resultAt ?? 0))) {
      const table: Table = {
        resultAt: row.resultAt,
        id: row.id,
        code: row.code,
        coins: row.coins,
        format: row.format,
        revision: row.revision,
        seats: row.seats.map((s) => ({ ...s, socket: null })),
        game: row.game,
        deadline: 0,
      }
      const finished = row.game.phase === 'over'
      for (const seat of table.seats) {
        if (seat.forfeited || seat.released) continue
        if (finished && (active.has(seat.userId) || this.seatsByUser.has(seat.userId))) {
          seat.released = true
          continue
        }
        this.seatsByUser.set(seat.userId, { table, seat })
      }
      const resumable = table.seats.some((s) => !s.forfeited && !s.released)
      if (resumable) this.tables.add(table)
      if (finished || !resumable) {
        // A final commit can precede both accounting and the first broadcast.
        // Replaying the decision must not consume the result viewing window.
        if (table.coins) void this.settle(table, row.game)
        else if (!resumable) void this.clean(table.id)
        if (resumable) timers.push(() => this.schedulePhase(table, row.game, row.remainingMs))
        continue
      }
      table.pausedMs = row.remainingMs
      timers.push(() =>
        this.schedule(table, this.timing.rejoinMs, () => {
          for (const seat of table.seats) {
            this.dispatch(table, () => {
              if (!seat.forfeited && !seat.socket?.connected && this.tables.has(table)) this.forfeit(table, seat)
            })
          }
          this.dispatch(table, () => this.unpause(table))
        }),
      )
    }
    if (timers.length)
      whenListening(() => {
        if (!this.closed) for (const arm of timers) arm()
      })
  }

  private unpause(table: Table) {
    if (
      table.pausedMs === undefined ||
      !table.game ||
      !this.tables.has(table) ||
      table.seats.some((s) => !s.forfeited && !s.socket?.connected)
    )
      return
    const delay = table.pausedMs
    table.pausedMs = undefined
    this.schedulePhase(table, table.game, delay)
  }

  private async clean(id: string) {
    if (!this.store) return
    for (;;) {
      try {
        await this.store.remove(id)
        return
      } catch (error) {
        if (this.closed || (error as Error)?.message === 'JOKER_STORE_OWNERSHIP_LOST') return
        await new Promise<void>((resolve) => setTimeout(resolve, 5000).unref())
      }
    }
  }

  close(): Promise<void> {
    this.closed = true
    const draining: Promise<void>[] = []
    for (const table of this.tables) {
      if (this.store && (table.game || table.pending)) {
        if (table.pending) draining.push(table.pending)
        else if (table.game && (table.game.phase !== 'over' || table.cancelTimer)) {
          const remaining = table.pausedMs ?? table.deadline - this.clock.now()
          // On graceful shutdown preserve the elapsed turn too. The previous
          // committed checkpoint is still safe after a failed final write.
          draining.push(this.store.save(this.row(table, table.game, remaining)).catch(() => {}))
        }
        this.retire(table)
      } else {
        if (table.coins?.state === 'active') this.refund(table.id)
        this.drop(table)
      }
    }
    return Promise.all(draining).then(() => {})
  }

  private enter(socket: MatchmakingSocket, payload: unknown, busy: () => boolean): void {
    const request = parseEnter(payload)
    if (!request) {
      socket.emit('joker:error', 'Invalid Joker table request.')
      return
    }
    const { userId, username } = socket.data
    const current = this.seatsByUser.get(userId)
    if ((request.kind !== 'resume' || current) && busy()) {
      socket.emit('joker:error', 'Leave your other match before joining Joker.')
      return
    }
    if (request.kind === 'resume') {
      if (!current) {
        socket.emit('joker:state', null)
        return
      }
      const { table, seat } = current
      const previous = seat.socket
      if (previous === socket) {
        this.sendView(table, seat)
        return
      }
      seat.cancelGrace?.()
      seat.cancelGrace = undefined
      seat.socket = socket
      if (previous) {
        this.superseded.add(previous)
        if (previous.connected) {
          previous.emit('joker:state', null)
          previous.emit('joker:error', 'Your Joker seat is now open on another connection.')
        }
      }
      this.unpause(table)
      if (!this.tryStart(table)) this.publish(table)
      return
    }
    if (current && current.table.game?.phase !== 'over') {
      socket.emit('joker:error', 'Resume or leave your current Joker table first.')
      return
    }
    const fee = request.fee ?? 0
    if (fee && (!this.coins || socket.data.isGuest !== false)) {
      socket.emit('joker:error', 'Sign in to enter a Coin tournament.')
      return
    }
    let table =
      request.kind === 'join'
        ? this.privateWaiting.get(request.code)
        : request.kind === 'public'
          ? this.publicWaiting.get(fee ? 'coins' : request.format)
          : undefined
    if ((!table && request.kind === 'join') || table?.seats.length === SEAT_COUNT) {
      socket.emit('joker:error', 'This private table is unavailable or full.')
      return
    }
    if (table && (table.coins?.fee ?? 0) !== fee) {
      if (table.code && table.coins) socket.emit('joker:quote', { code: table.code, fee: table.coins.fee })
      else socket.emit('joker:error', 'That fee does not match this table.')
      return
    }
    if (current) {
      // Do not reserve a new seat while the old result can still be recovered.
      // Recheck availability and the connection after the write.
      this.releaseResult(current.table, current.seat, () => {
        if (socket.connected && !this.superseded.has(socket)) this.enter(socket, request, busy)
      })
      return
    }
    if (!table) {
      if (request.kind === 'join') return
      table = this.createTable(request.format, request.kind === 'create', fee)
    }
    const seat: Seat = { userId, name: username, socket, forfeited: false, timeouts: 0 }
    table.seats.push(seat)
    this.seatsByUser.set(userId, { table, seat })
    if (!this.tryStart(table)) this.publish(table)
  }

  private createTable(format: JokerFormat, privateRoom: boolean, fee: number): Table {
    let code: string | null = null
    if (privateRoom) {
      do {
        code = randomBytes(6).toString('hex').toUpperCase()
      } while (this.privateWaiting.has(code))
    }
    const table: Table = {
      coins: fee ? { fee, state: 'waiting' } : undefined,
      id: randomUUID(),
      code,
      format,
      seats: [],
      game: null,
      revision: 0,
      deadline: 0,
    }
    this.tables.add(table)
    if (code) this.privateWaiting.set(code, table)
    else this.publicWaiting.set(fee ? 'coins' : format, table)
    this.schedule(table, this.timing.waitingMs, () =>
      this.drop(table, 'The Joker table expired while waiting for players.'),
    )
    return table
  }

  private removeFromWaiting(table: Table): void {
    if (table.code) {
      if (this.privateWaiting.get(table.code) === table) this.privateWaiting.delete(table.code)
    } else if (this.publicWaiting.get(table.coins ? 'coins' : table.format) === table) {
      this.publicWaiting.delete(table.coins ? 'coins' : table.format)
    }
  }

  private tryStart(table: Table): boolean {
    if (
      table.coins?.state === 'charging' ||
      table.game ||
      table.seats.length !== SEAT_COUNT ||
      !table.seats.every((seat) => seat.socket?.connected)
    ) {
      return false
    }
    this.removeFromWaiting(table)
    for (let index = SEAT_COUNT - 1; index > 0; index--) {
      const swap = this.randomIndex(index + 1)
      const seat = table.seats[index]
      table.seats[index] = table.seats[swap]
      table.seats[swap] = seat
    }
    table.cancelTimer?.()
    table.cancelTimer = undefined
    if (table.coins) {
      table.coins.state = 'charging'
      this.publish(table)
    }
    const mode = table.format === 'tournament' ? 'nines' : table.format
    const game = newGame(0, mode, false, this.randomIndex)
    const deal = () => {
      if (table.coins) table.coins.state = 'active'
      table.game = game
      this.schedulePhase(table, game)
      this.publish(table)
    }
    const fee = table.coins?.fee
    if (this.store) {
      const row = this.row(table, game, this.timing.turnMs)
      const write = () =>
        fee
          ? this.coins!.startNines(
              table.id,
              table.seats.map((s) => s.userId),
              fee,
              !!table.code,
              (client) => this.store!.insert(row, client),
            )
          : this.store!.insert(row)
      this.persist(table, write, deal, true)
    } else if (fee) void this.charge(table, fee, deal)
    else deal()
    return true
  }

  private rejectEntry(table: Table, code: string) {
    if (this.tables.has(table))
      this.drop(
        table,
        code === 'TOURNAMENT_DISABLED'
          ? 'Coin tournaments are currently unavailable.'
          : code === 'INSUFFICIENT_FUNDS'
            ? 'A player had insufficient Coins. No entry was charged.'
            : 'The tournament could not start. Check your balance and tournament history.',
      )
  }

  private refund(id: string) {
    // Durable interrupted games are also covered by the orphan recovery sweep.
    void this.coins!.voidNines(id).catch(() => {})
  }

  private async charge(table: Table, fee: number, deal: () => void) {
    try {
      await this.coins!.startNines(
        table.id,
        table.seats.map((s) => s.userId),
        fee,
        !!table.code,
      )
    } catch (error) {
      // A lost commit acknowledgement may still have created a paid instance.
      this.refund(table.id)
      this.rejectEntry(table, (error as Error)?.message)

      return
    }
    if (!this.tables.has(table) || !table.seats.every((s) => s.socket?.connected)) {
      this.refund(table.id)
      if (this.tables.has(table)) this.drop(table, 'A player disconnected before the deal. Entries will be returned.')
      return
    }
    deal()
  }

  private move(socket: MatchmakingSocket, payload: unknown): void {
    const request = parseMove(payload)
    const current = this.seatsByUser.get(socket.data.userId)
    if (!request || !current || current.seat.socket !== socket || current.table.id !== request.id) {
      socket.emit('joker:error', 'Invalid Joker move or inactive connection.')
      return
    }
    const { table, seat } = current
    const game = table.game
    if (
      table.pending ||
      table.pausedMs !== undefined ||
      request.revision !== table.revision ||
      this.clock.now() >= table.deadline
    ) {
      socket.emit('joker:error', 'That Joker move is out of date.')
      return
    }
    if (!game || table.seats[game.turn] !== seat || (game.phase !== 'bid' && game.phase !== 'play')) {
      socket.emit('joker:error', 'It is not your turn.')
      return
    }
    const next =
      request.kind === 'bid' ? bid(game, request.amount) : play(game, request.card, request.call, request.suit)
    if (next === game) {
      socket.emit('joker:error', 'That move is not legal.')
      return
    }
    seat.timeouts = 0
    this.updateGame(table, next)
  }

  private leave(socket: MatchmakingSocket, payload: unknown): void {
    const current = this.seatsByUser.get(socket.data.userId)
    if (!current || current.seat.socket !== socket || current.table.id !== record(payload)?.id) return
    const { table, seat } = current
    if (table.coins?.state === 'charging') {
      socket.emit('joker:error', 'All four seats are confirmed. Entry is being checked.')
      return
    }
    if (!table.game) this.releaseWaiting(table, seat)
    else if (table.game.phase === 'over') this.releaseResult(table, seat)
    else this.forfeit(table, seat)
  }

  private disconnect(socket: MatchmakingSocket): void {
    const current = this.seatsByUser.get(socket.data.userId)
    if (!current || current.seat.socket !== socket) return
    const { table, seat } = current
    seat.socket = null
    if (table.coins?.state === 'charging') {
      this.drop(table, 'A player disconnected before the deal. Any charges will be returned.')
      return
    }
    if (!table.game && (!table.code || table.coins)) {
      this.releaseWaiting(table, seat)
      return
    }
    if (table.pausedMs === undefined && table.game?.phase !== 'over') {
      const grace = table.game ? this.timing.reconnectMs : this.timing.privateGraceMs
      const cancel = this.clock.after(grace, () =>
        this.dispatch(table, () => {
          if (seat.cancelGrace !== cancel || !this.tables.has(table)) return
          if (table.game) this.forfeit(table, seat)
          else this.releaseWaiting(table, seat)
        }),
      )
      seat.cancelGrace = cancel
    }
    this.publish(table)
  }

  private releaseSeat(table: Table, seat: Seat, notify: boolean): MatchmakingSocket | null {
    seat.cancelGrace?.()
    seat.cancelGrace = undefined
    if (this.seatsByUser.get(seat.userId)?.table === table) this.seatsByUser.delete(seat.userId)
    const socket = seat.socket
    seat.socket = null
    if (notify && socket?.connected) socket.emit('joker:state', null)
    return socket
  }

  private releaseWaiting(table: Table, seat: Seat): void {
    this.releaseSeat(table, seat, true)
    table.seats.splice(table.seats.indexOf(seat), 1)
    if (table.seats.length) this.publish(table)
    else this.drop(table)
  }

  private releaseResult(table: Table, seat: Seat, afterRelease?: () => void): void {
    seat.released = true
    const row = this.row(table, table.game!, table.deadline - this.clock.now())
    this.persist(
      table,
      () => this.store!.save(row),
      () => {
        // Clear the actual result viewer even when a different tab initiated the switch.
        this.releaseSeat(table, seat, true)
        if (table.seats.some((member) => this.seatsByUser.get(member.userId)?.table === table)) this.publish(table)
        else this.drop(table)
        afterRelease?.()
      },
    )
  }

  private forfeit(table: Table, seat: Seat, reason?: string): void {
    const game = table.game
    if (!game || game.phase === 'over' || seat.forfeited) return
    seat.forfeited = true
    const standIn = table.seats[game.turn] === seat && (game.phase === 'bid' || game.phase === 'play')
    const remaining = standIn ? this.timing.standInMs : (table.pausedMs ?? table.deadline - this.clock.now())
    const row = this.row(table, game, remaining)
    this.persist(
      table,
      () => this.store!.save(row),
      () => {
        const socket = this.releaseSeat(table, seat, true)
        if (reason && socket?.connected) socket.emit('joker:error', reason)
        if (table.seats.every((member) => member.forfeited)) {
          if (table.coins) void this.settle(table, game)
          else void this.clean(table.id)
          this.drop(table)
          return
        }
        if (table.pausedMs !== undefined) {
          table.pausedMs = remaining
          this.unpause(table)
        } else if (standIn) this.schedulePhase(table, game)
        this.publish(table)
      },
    )
  }

  private drop(table: Table, reason?: string): void {
    if (table.game?.phase === 'over' && table.coins?.state !== 'pending') void this.clean(table.id)
    table.cancelTimer?.()
    this.removeFromWaiting(table)
    this.tables.delete(table)
    for (const seat of table.seats) {
      const socket = this.releaseSeat(table, seat, true)
      if (reason && socket?.connected) socket.emit('joker:error', reason)
    }
  }

  private schedule(table: Table, ms: number, action: () => void): void {
    table.cancelTimer?.()
    table.deadline = this.clock.now() + ms
    const cancel = this.clock.after(ms, () =>
      this.dispatch(table, () => {
        if (table.cancelTimer === cancel && this.tables.has(table)) action()
      }),
    )
    table.cancelTimer = cancel
  }

  private phaseDelay(table: Table, game: State) {
    if (game.phase === 'over') return this.timing.resultMs
    if (game.phase === 'trick') return this.timing.trickMs
    if (game.phase === 'score') return this.timing.scoreMs
    return table.seats[game.turn].forfeited ? this.timing.standInMs : this.timing.turnMs
  }

  private schedulePhase(table: Table, game: State, delay = this.phaseDelay(table, game)): void {
    if (game.phase === 'over') {
      for (const seat of table.seats) {
        seat.cancelGrace?.()
        seat.cancelGrace = undefined
      }
      this.schedule(table, delay, () => this.drop(table))
    } else if (game.phase === 'trick' || game.phase === 'score') {
      this.schedule(table, delay, () => this.updateGame(table, advance(game, this.randomIndex)))
    } else {
      const seat = table.seats[game.turn]
      this.schedule(table, delay, () => this.handleTimeout(table, game, seat))
    }
  }

  private handleTimeout(table: Table, game: State, seat: Seat): void {
    if (seat.socket?.connected && ++seat.timeouts >= TIMEOUT_LIMIT) {
      this.forfeit(table, seat, 'Your Joker seat was forfeited after repeated turn timeouts.')
      return
    }
    this.updateGame(table, bot(game))
  }

  private updateGame(table: Table, game: State): void {
    if (game.phase === 'over') table.resultAt = Date.now()
    const row = this.row(table, game, this.phaseDelay(table, game))
    this.persist(
      table,
      () => this.store!.save(row),
      () => {
        table.game = game
        this.schedulePhase(table, game)
        if (game.phase === 'over' && table.coins) {
          table.coins.state = 'pending'
          void this.settle(table, game)
        }
        this.publish(table)
      },
    )
  }

  private async settle(table: Table, game: State) {
    const results = table.seats.map(({ userId, forfeited }, i) => ({ userId, forfeited, score: game.scores[i] }))
    // Retain the exact decision across transient errors, even if every result viewer leaves.
    const eligible = results.filter((p) => !p.forfeited)
    const top = Math.max(...eligible.map((p) => p.score))
    for (let attempt = 0; ; attempt++) {
      try {
        await this.coins!.finishNines(table.id, results)
        break
      } catch {
        if (this.closed || (!this.store && attempt >= 120)) return
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(30000, 1000 * 2 ** attempt)).unref())
      }
    }
    if (!this.closed && !this.tables.has(table)) void this.clean(table.id)
    table.coins!.state = eligible.filter((p) => p.score === top).length === 1 ? 'settled' : 'refunded'
    if (this.tables.has(table)) this.publish(table)
  }

  private publish(table: Table): void {
    table.revision++
    for (const seat of table.seats) this.sendView(table, seat)
  }

  private sendView(table: Table, seat: Seat): void {
    if (!seat.socket?.connected) return
    const viewer = table.seats.indexOf(seat)
    const ordered = [...table.seats.slice(viewer), ...table.seats.slice(0, viewer)]
    const game = table.game ? forViewer(table.game, viewer) : null
    let winners: number[] = []
    if (game?.phase === 'over') {
      const eligible = ordered.flatMap((member, index) => (member.forfeited ? [] : [index]))
      const best = Math.max(...eligible.map((index) => game.scores[index]))
      winners = eligible.filter((index) => game.scores[index] === best)
    }
    const view: JokerView = {
      id: table.id,
      revision: table.revision,
      format: table.format,
      code: table.code,
      coins: table.coins && { ...table.coins },
      players: ordered.map(({ name, socket, forfeited }) => ({ name, connected: !!socket?.connected, forfeited })),
      game,
      remainingMs: table.pausedMs ?? Math.max(0, Math.ceil(table.deadline - this.clock.now())),
      ...(table.pausedMs !== undefined
        ? { rejoiningMs: Math.max(0, Math.ceil(table.deadline - this.clock.now())) }
        : {}),
      winners,
    }
    seat.socket.emit('joker:state', view)
  }
}
