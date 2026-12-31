import { GAME_MANIFESTS, type GameManifest } from '@derasarium/shared'

// Four-seat games use their own routes and cannot enter two-seat queues or Coin brackets.
export const joker: GameManifest = {
  id: 'georgian-joker', title: 'Georgian Joker', tagline: 'Bid and take tricks in a four-player card game.',
  genre: 'turn-based-board', certified: false, modes: ['practice'], certificationScope: 'NOT_CERTIFIED',
  thumbnail: 'georgian-joker', modulePath: './georgian-joker/rules', i18nKeyPrefix: 'georgianJoker',
  matchConfig: { defaultDurationSec: 0, minPlayers: 4, maxPlayers: 4, tieBreaker: 'draw' },
}
export const practiceCatalog = [...GAME_MANIFESTS, joker]
export const jokerOnlinePath = '/play/georgian-joker'
export const jokerPath = '/practice/georgian-joker'
