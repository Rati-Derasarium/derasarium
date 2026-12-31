import type { PoolClient } from 'pg'
import { newGame, type State, type Card } from '@derasarium/games/georgian-joker/rules'
import { PRIVATE_TOURNAMENT_MAX_ENTRY_COINS, type JokerFormat, type JokerView } from '@derasarium/shared'

// Server-only. A checkpoint contains four private hands, never socket objects or credentials.
export type JokerCheckpoint = {
  version: 1
  id: string
  revision: number
  format: JokerFormat
  code: string | null
  seats: { userId: string; name: string; forfeited: boolean; timeouts: number; released?: boolean }[]
  game: State
  remainingMs: number
  resultAt?: number
  coins?: JokerView['coins']
}

export interface JokerPersistence {
  claim(): Promise<JokerCheckpoint[]>
  insert(row: JokerCheckpoint, client?: PoolClient): Promise<void>
  save(row: JokerCheckpoint): Promise<void>
  remove(id: string): Promise<void>
}

function card(c: Card) {
  return (
    c &&
    ['S', 'D', 'H', 'C'].includes(c.suit) &&
    Number.isInteger(c.rank) &&
    ((c.rank >= 7 && c.rank <= 14) || c.rank === (['S', 'C'].includes(c.suit) ? 0 : 6))
  )
}
const index = (n: number) => Number.isInteger(n) && n >= 0 && n < 4

/** Reject incompatible snapshots before accepting any new seats. Do not log card data. */
export function checkCheckpoint(row: JokerCheckpoint): void {
  const invalid = () => {
    throw Error('Invalid Joker checkpoint')
  }
  if (
    row?.version !== 1 ||
    !['quick', 'classic', 'nines', 'tournament'].includes(row.format) ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !Number.isFinite(row.remainingMs) ||
    row.remainingMs < 0 ||
    (row.resultAt !== undefined && (!Number.isSafeInteger(row.resultAt) || row.game.phase !== 'over')) ||
    row.seats.length !== 4 ||
    new Set(row.seats.map((s) => s.userId)).size !== 4 ||
    row.seats.some(
      (s) =>
        !s.userId ||
        typeof s.name !== 'string' ||
        (s.released !== undefined && (s.released !== true || row.game.phase !== 'over')) ||
        typeof s.forfeited !== 'boolean' ||
        !Number.isInteger(s.timeouts) ||
        s.timeouts < 0 ||
        s.timeouts > 3,
    )
  )
    invalid()
  const g = row.game
  if (
    row.coins &&
    (row.format !== 'tournament' ||
      !['active', 'pending'].includes(row.coins.state) ||
      !Number.isInteger(row.coins.fee) ||
      row.coins.fee < 1 ||
      row.coins.fee > PRIVATE_TOURNAMENT_MAX_ENTRY_COINS)
  )
    invalid()
  const schedule = newGame(0, row.format === 'tournament' ? 'nines' : row.format, false).schedule
  if (
    !['bid', 'play', 'trick', 'score', 'over'].includes(g.phase) ||
    g.choose ||
    !index(g.turn) ||
    !index(g.dealer) ||
    !Number.isInteger(g.index) ||
    g.index < 0 ||
    g.size !== schedule[g.index] ||
    JSON.stringify(schedule) !== JSON.stringify(g.schedule) ||
    g.hands.length !== 4 ||
    g.bids.length !== 4 ||
    g.scores.length !== 4 ||
    g.won.length !== 4 ||
    g.trick.length > 4 ||
    g.trick.some((p) => !index(p.seat)) ||
    g.scores.some((n) => !Number.isInteger(n) || n < 0) ||
    g.hands.some((h) => h.length > g.size)
  )
    invalid()
  const cards = [...g.hands.flat(), ...g.trick.map((p) => p.card)]
  if (
    cards.some((c) => !card(c)) ||
    new Set(cards.map((c) => c.rank + c.suit)).size !== cards.length ||
    !g.indicator ||
    !card(g.indicator) ||
    g.history.length !== g.index + Number(g.phase === 'score' || g.phase === 'over')
  )
    invalid()
}
