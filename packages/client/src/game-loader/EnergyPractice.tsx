import { useEffect, useState } from 'react'
import { EnergyBoard, FlightGuide } from './EnergyBoard'
import { progressPrefix } from '../lib/playerProgress'
import { usePracticeActivity } from './usePracticeActivity'
export default function EnergyPractice({
  identity,
  exit,
  invite,
}: {
  identity?: string | null
  exit: () => void
  invite?: () => void
}) {
  const [paused, pause] = useState(false)
  const [playing, play] = useState(false)
  const [sound, toggle] = useState(true)
  const activity = usePracticeActivity('energy-fight')
  useEffect(() => {
    if (!playing) return
    const stop = () => {
      if (document.hidden) pause(true)
    }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat) {
        e.stopPropagation()
        pause((p) => !p)
      }
    }
    document.addEventListener('visibilitychange', stop)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('visibilitychange', stop)
      window.removeEventListener('keydown', key, true)
    }
  }, [playing])
  return (
    <div className="ac-game-shell">
      <header className="ac-game-shell__header ef-header">
        <strong>Energy Fight</strong>
        <button type="button" className="ac-btn ac-btn--ghost" aria-pressed={sound} onClick={() => toggle(!sound)}>
          Sound {sound ? 'on' : 'off'}
        </button>
        {playing && (
          <button type="button" className="ac-btn ac-btn--ghost" onClick={() => pause(!paused)}>
            {paused ? 'Resume' : 'Pause'}
          </button>
        )}
        <button type="button" className="ac-btn ac-btn--ghost" onClick={exit}>
          Exit
        </button>
      </header>
      <div className="ef-stage">
        <EnergyBoard
          prefix={identity ? progressPrefix(identity) : undefined}
          sound={sound}
          paused={paused}
          onStart={() => {
            play(true)
            activity.start()
          }}
          onFinish={() => {
            play(false)
            activity.end(true)
          }}
        />
        <FlightGuide />
        {!playing && invite && (
          <button type="button" className="ac-btn ac-btn--ghost" onClick={invite}>
            Play with a friend
          </button>
        )}
        {paused && (
          <div className="ef-pause">
            <button type="button" className="ac-btn ac-btn--primary" onClick={() => pause(false)}>
              Resume fight
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
