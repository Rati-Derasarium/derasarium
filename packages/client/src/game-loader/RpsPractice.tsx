import { useCallback, useState } from 'react'
import { useProgressReceipt } from '../components/ProgressActivity'
import { RpsBoard } from './RpsBoard'

export default function RpsPractice({ exit, invite }: { exit: () => void; invite?: () => void }) {
  const [seed, restart] = useState(1)
  const [result, record] = useState<string>()
  const finish = useCallback(() => record(crypto.randomUUID()), [])
  const progress = useProgressReceipt('rock-paper-scissors', result)
  return (
    <div className="ac-game-shell">
      <header className="ac-game-shell__header">
        <strong>Rock Paper Scissors</strong>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={exit}>
          Exit
        </button>
      </header>
      <div className="rps-stage">
        <RpsBoard
          key={seed}
          seed={seed}
          paused={false}
          onFinish={finish}
          onReplay={() => {
            record(undefined)
            restart((n) => n + 1)
          }}
        />
        {progress}
        {invite && (
          <button type="button" className="ac-btn ac-btn--ghost" onClick={invite}>
            Play with a friend
          </button>
        )}
      </div>
    </div>
  )
}
