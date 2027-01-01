import { useCallback } from 'react'
import { Skybreak } from '../../game-loader/sky/Skybreak'
import { usePracticeSound } from '../preferences'
import type { ArcadeRunProps } from './runtime'

export default function EnergyFight({ paused, onFinish, onLibrary, onStart }: ArcadeRunProps & { onStart?: () => void }) {
  const { sound } = usePracticeSound()
  const handleEnd = useCallback((completed: boolean) => {
    if (completed) onFinish()
  }, [onFinish])
  return <Skybreak exit={onLibrary} embedded paused={paused} sound={sound} onStart={onStart} onEnd={handleEnd} />
}
