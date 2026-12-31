import { DuskBoard, DuskGuide } from '../../game-loader/DuskBoard'
import { usePracticeSound } from '../preferences'
import type { ArcadeRunProps } from './runtime'

export default function DuskClash({ paused, onFinish, onStart }: ArcadeRunProps & { onStart?: () => void }) {
  const { sound } = usePracticeSound()
  return (
    <div className="ef-stage">
      <DuskBoard paused={paused} onFinish={onFinish} sound={sound} onStart={() => onStart?.()} onMenu={onStart} />
      <DuskGuide />
    </div>
  )
}
