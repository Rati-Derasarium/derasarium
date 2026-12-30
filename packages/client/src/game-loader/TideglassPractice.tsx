import { useEffect, useRef, useState } from 'react'
import { TideglassModule } from '@derasarium/games/tideglass'
import { TIDEGLASS_GAME_ID, type GameOverPayload } from '@derasarium/shared'
import { useProgressReceipt } from '../components/ProgressActivity'
import { trackActivity } from '../lib/activity'
import { progressPrefix } from '../lib/playerProgress'
import { isPracticeAbandoned } from './practiceResult'
import { usePracticeActivity } from './usePracticeActivity'
import './tideglass.css'

type Props = {
  identity?: string | null
  onExit: () => void
  onPlayWithFriend?: () => void
}

export default function TideglassPractice(props: Props) {
  const { identity } = props
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const [receiptId, setReceiptId] = useState<string>()
  const receipt = useProgressReceipt(TIDEGLASS_GAME_ID, receiptId)
  const { start, end } = usePracticeActivity(TIDEGLASS_GAME_ID)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const previous = document.title
    document.title = 'Derasarium · Practice: Tideglass'
    return () => { document.title = previous }
  }, [])

  useEffect(() => {
    if (!host.current) return
    const game = new TideglassModule()
    function finish(event: Event) {
      const result = (event as CustomEvent<GameOverPayload>).detail
      const completed = !isPracticeAbandoned(result.reason)
      end(completed)
      if (completed) setReceiptId(crypto.randomUUID())
    }
    game.configure({
      prefix: progressPrefix(identity ?? 'tideglass-practice-guest'),
      onExit: () => latest.current.onExit(),
      onInvite: latest.current.onPlayWithFriend ? () => latest.current.onPlayWithFriend?.() : undefined,
      onStart: start,
      onAbandon: () => end(false),
    })
    game.addEventListener('gameOver', finish)
    try {
      game.init(host.current, 'practice', null, Math.floor(Math.random() * 0x100000000))
      game.start()
    } catch {
      trackActivity('load_failure', TIDEGLASS_GAME_ID)
      setFailed(true)
    }
    return () => {
      game.removeEventListener('gameOver', finish)
      game.destroy()
    }
  }, [identity, start, end])

  return (
    <div className="ac-game-shell" data-practice={TIDEGLASS_GAME_ID}>
      <div className="ac-game-shell__stage tideglass-stage">
        <div className="tideglass-host" ref={host} />
        {failed && <div className="tideglass-load-error">
          <p role="alert">Tideglass could not start.</p>
          <button type="button" className="ac-btn ac-btn--secondary" onClick={props.onExit}>Exit</button>
        </div>}
        <div className="tideglass-receipt">{receipt}</div>
      </div>
    </div>
  )
}
