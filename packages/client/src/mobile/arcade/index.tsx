import { lazy, Suspense } from 'react'
import type { ArcadeRunProps } from './runtime'
import './arcade.css'

const games = {
  'prism-drop': lazy(() => import('./PrismDrop')),
  'dusk-clash': lazy(() => import('./DuskClash')),
  'energy-fight': lazy(() => import('./EnergyFight')),
  'rock-paper-scissors': lazy(() => import('./RockPaperScissors')),
  'tideglass': lazy(() => import('./Tideglass')),
  '2048-blitz': lazy(() => import('./Blitz2048')),
  'neon-snake': lazy(() => import('./NeonSnake')),
  'memory-heist': lazy(() => import('./MemoryHeist')),
}

export type ArcadeGameId = keyof typeof games

export default function OfflineArcade({ gameId, ...run }: ArcadeRunProps & { gameId: ArcadeGameId; onStart?: () => void }) {
  const Game = games[gameId]
  return (
    <section className="mobile-arcade" data-arcade-game={gameId}>
      <Suspense fallback={<p className="arcade-notice" role="status">Loading game…</p>}>
        <Game {...run} />
      </Suspense>
    </section>
  )
}
