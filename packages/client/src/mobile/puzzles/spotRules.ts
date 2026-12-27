import { SPOT_COOLDOWN_MS, SPOT_HIT, SPOT_MISS, SPOT_REVEAL_MS, SPOT_ROUNDS, SPOT_ROUND_MS, SPOT_TARGETS } from '@derasarium/shared'

export const places = ['Pine Lake', 'Moonlit Bay', 'Sunset Cove', 'Alpine Village', 'Autumn Hills', 'Blue Harbor']
// Centers in the 480 × 300 artboard. The drawings and targets are local to practice.
export const points = [[67, 57], [193, 46], [305, 62], [408, 50], [77, 160], [201, 142],
  [353, 146], [132, 248], [279, 225], [415, 253]] as const

export function makeTour(seed: number) {
  let state = seed >>> 0
  function shuffle(length: number) {
    const result = Array.from({ length }, (_, i) => i)
    for (let i = length - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      const j = Math.floor(state / 4294967296 * (i + 1))
      ;[result[i], result[j]] = [result[j], result[i]]
    }
    return result
  }
  return shuffle(places.length).slice(0, SPOT_ROUNDS).map(scene => ({
    scene, changes: shuffle(points.length).slice(0, SPOT_TARGETS), flip: shuffle(points.length).slice(0, 5),
  }))
}

export type SpotGame = {
  at: number
  phase: 'play' | 'reveal' | 'done'
  left: number
  score: number
  hits: number
  found: number[]
  miss: [number, number] | null
  cooldown: number
}
export const initial: SpotGame = { at: 0, phase: 'play', left: SPOT_ROUND_MS, score: 0, hits: 0, found: [], miss: null, cooldown: 0 }

export function advance(game: SpotGame, ms: number): SpotGame {
  if (game.phase === 'done') return game
  if (game.left > ms) {
    return { ...game, left: game.left - ms, cooldown: Math.max(0, game.cooldown - ms),
      miss: game.cooldown > ms ? game.miss : null }
  }
  if (game.phase === 'play') return { ...game, phase: 'reveal', miss: null, left: SPOT_REVEAL_MS }
  if (game.at + 1 === SPOT_ROUNDS) return { ...game, phase: 'done', left: 0 }
  return { ...initial, at: game.at + 1, score: game.score, hits: game.hits }
}

export function tap(game: SpotGame, changes: number[], x: number, y: number): SpotGame {
  if (game.phase !== 'play' || game.cooldown > 0) return game
  const hit = changes.find(i => Math.hypot(x - points[i][0], y - points[i][1]) <= 39)
  if (hit === undefined) return { ...game, miss: [x, y], cooldown: SPOT_COOLDOWN_MS, score: game.score - SPOT_MISS }
  if (game.found.includes(hit)) return game
  const found = [...game.found, hit]
  const next = { ...game, found, score: game.score + SPOT_HIT, hits: game.hits + 1, miss: null, cooldown: SPOT_COOLDOWN_MS }
  return found.length === SPOT_TARGETS ? advance(next, next.left) : next
}
