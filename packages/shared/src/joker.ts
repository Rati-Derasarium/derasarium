import type { Card, State, Suit } from '@derasarium/games/georgian-joker/rules'

export type JokerFormat = 'quick' | 'classic' | 'nines' | 'tournament'
export type JokerEnter =
  | { kind: 'public' | 'create'; format: JokerFormat; fee?: number }
  | { kind: 'join'; code: string; fee?: number }
  | { kind: 'resume' }
export type JokerMove = { id: string; revision: number } & (
  { kind: 'bid'; amount: number } | { kind: 'play'; card: Card; call?: 'high' | 'low'; suit?: Suit }
)
export type JokerPlayer = { name: string; connected: boolean; forfeited: boolean }
export type JokerGame = Omit<State, 'seed' | 'hands'> & { hand: Card[]; counts: number[] }
export type JokerView = {
  id: string
  revision: number
  format: JokerFormat
  code: string | null
  coins?: { fee: number; state: 'waiting' | 'charging' | 'active' | 'pending' | 'settled' | 'refunded' }
  players: JokerPlayer[]
  game: JokerGame | null
  remainingMs: number
  rejoiningMs?: number
  winners: number[]
}
