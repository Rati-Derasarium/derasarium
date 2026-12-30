import { useLayoutEffect, useRef } from 'react'
import { TideglassModule } from '@derasarium/games/tideglass'
import type { GameOverPayload } from '@derasarium/shared'
import { usePracticeSound } from '../preferences'
import type { ArcadeRunProps } from './runtime'
import '../../game-loader/tideglass.css'

export default function Tideglass(props: ArcadeRunProps & { onStart?: () => void }) {
  const { seed, paused } = props
  const { sound, toggleSound } = usePracticeSound()
  const host = useRef<HTMLDivElement>(null)
  const module = useRef<TideglassModule | null>(null)
  const latest = useRef({ ...props, sound, toggleSound })
  latest.current = { ...props, sound, toggleSound }

  useLayoutEffect(() => {
    if (!host.current) return
    const game = new TideglassModule()
    module.current = game
    function finish(event: Event) {
      const result = (event as CustomEvent<GameOverPayload>).detail
      if (result.reason === 'completed' || result.reason === 'time') latest.current.onFinish()
    }
    game.configure({
      prefix: 'derasarium.practice.',
      embedded: true,
      sound: latest.current.sound,
      onToggleSound: () => latest.current.toggleSound(),
      onExit: () => latest.current.onLibrary(),
      onStart: () => latest.current.onStart?.(),
    })
    game.addEventListener('gameOver', finish)
    try {
      game.init(host.current, 'practice', null, seed)
      game.start()
    } catch (error) {
      game.destroy()
      module.current = null
      throw error
    }
    return () => {
      module.current = null
      game.removeEventListener('gameOver', finish)
      game.destroy()
    }
  }, [seed])

  useLayoutEffect(() => { module.current?.setLocked(paused) }, [paused, seed])
  useLayoutEffect(() => { module.current?.setSound(sound) }, [sound, seed])
  return <div className="tideglass-host" ref={host} />
}
