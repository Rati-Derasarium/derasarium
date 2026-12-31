import { useLayoutEffect, useRef, useState } from 'react'
import createGame, { type RpsModule } from '@derasarium/games/rock-paper-scissors'
import './rps.css'

type Props = { seed: number; paused: boolean; onFinish: () => void; onReplay: () => void }

export function RpsBoard({ seed, paused, onFinish, onReplay }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<RpsModule | null>(null)
  const [done, finish] = useState(false)
  useLayoutEffect(() => {
    const instance = createGame()
    game.current = instance
    instance.init(host.current!, 'practice', null, seed)
    instance.addEventListener(
      'gameOver',
      () => {
        finish(true)
        onFinish()
      },
      { once: true },
    )
    return () => {
      instance.destroy()
      game.current = null
    }
  }, [seed, onFinish])
  useLayoutEffect(() => {
    if (paused) game.current?.pause()
    else game.current?.start()
  }, [paused, seed, onFinish])
  return (
    <div className="rps-board">
      <div ref={host} />
      {done && (
        <button type="button" className="rps-replay" disabled={paused} onClick={onReplay}>
          Play again
        </button>
      )}
    </div>
  )
}
