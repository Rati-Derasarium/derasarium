import type { Card, Suit } from '@derasarium/games/georgian-joker/rules'
import type { CSSProperties } from 'react'

export const suits: Record<Suit, string> = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' }
export const symbols = { S: '♠', H: '♥', D: '♦', C: '♣' }
const names: Record<number, string> = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' }

export function label({ rank, suit }: Card) {
  return rank ? (names[rank] ?? rank) + ' of ' + suits[suit] : (suit === 'C' ? 'Red' : 'Black') + ' Joker'
}
export function fan(i: number, count: number, degrees: number, lift: number): CSSProperties {
  const offset = i - (count - 1) / 2
  return { '--i': i, '--angle': offset * degrees + 'deg', '--lift': offset * offset * lift + '%' } as CSSProperties
}
