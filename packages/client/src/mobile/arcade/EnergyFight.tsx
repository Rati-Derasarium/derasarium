import { EnergyBoard, FlightGuide } from '../../game-loader/EnergyBoard'
import { usePracticeSound } from '../preferences'
import type { ArcadeRunProps } from './runtime'

export default function EnergyFight({ paused, onFinish, onStart }: ArcadeRunProps & { onStart?: () => void }) {
  const { sound } = usePracticeSound()
  return (
    <div className="ef-stage">
      <EnergyBoard paused={paused} onFinish={onFinish} sound={sound} onStart={() => onStart?.()} onMenu={onStart} />
      <FlightGuide />
    </div>
  )
}
