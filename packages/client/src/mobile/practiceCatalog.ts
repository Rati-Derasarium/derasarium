import { games as online } from './catalog'
export { categories, type Category } from './catalog'

// Solo tables must never enter the two-seat duel picker or friend invite parser.
export const games = [...online, { id: 'georgian-joker', title: 'Georgian Joker', category: 'Board' }] as const
export type Game = typeof games[number]
