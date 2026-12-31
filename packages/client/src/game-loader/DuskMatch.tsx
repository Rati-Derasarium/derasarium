import { useLayoutEffect, useRef, useState } from 'react'
import { DuskArena } from '@derasarium/games/dusk-clash'
import {
  neutralDusk,
  type DuskInput,
  type DuskStatePayload,
  type DuskEndedPayload,
  type DuskErrorPayload,
  type DuskInputPayload,
} from '@derasarium/shared'
import './energy.css'
import './dusk.css'

type Props = {
  match: { matchId: string; opponentUsername: string }
  state: DuskStatePayload | null
  ended: DuskEndedPayload | null
  error: DuskErrorPayload | null
  connected: boolean
  locked: boolean
  onSubmit: (message: DuskInputPayload) => void
  onSync: (matchId: string) => void
  onForfeit: (matchId: string) => void
}
export function DuskMatch({
  match: { matchId, opponentUsername },
  connected,
  locked,
  state,
  ended,
  error,
  onSubmit,
  onSync,
  onForfeit,
}: Props) {
  const host = useRef<HTMLDivElement>(null)
  const arena = useRef<DuskArena | null>(null)
  const seq = useRef(0)
  const [confirm, setConfirm] = useState(false)
  const frame = ended?.matchId === matchId ? ended : state?.matchId === matchId ? state : null
  const playing = connected && !locked && !ended && !!frame && !frame.recovering && frame.state.tick > 0
  const live = useRef(false)
  useLayoutEffect(() => {
    let last = 0,
      input = neutralDusk()
    function send() {
      if (!live.current) return
      onSubmit({ matchId, seq: ++seq.current, input })
      last = performance.now()
    }
    const view = new DuskArena(host.current!, (value: DuskInput) => {
      input = value
      send()
    })
    arena.current = view
    const timer = window.setInterval(() => {
      if (performance.now() - last >= 100) send()
    }, 40)
    return () => {
      clearInterval(timer)
      view.destroy()
      arena.current = null
    }
  }, [matchId, onSubmit])
  useLayoutEffect(() => {
    if (!connected || locked || ended) return
    onSync(matchId)
    const timer = window.setInterval(() => {
      if (!live.current) onSync(matchId)
    }, 1800)
    return () => window.clearInterval(timer)
  }, [matchId, connected, locked, ended, onSync])
  useLayoutEffect(() => {
    const view = arena.current!
    live.current = playing
    view.enable(playing, !frame)
    if (frame) {
      seq.current = Math.max(seq.current, frame.seq)
      view.show(frame.state, frame.seat, opponentUsername)
    }
    if (!playing)
      view.panel.textContent = ended ? 'Duel complete' : !connected ? 'Reconnecting…' : frame?.recovering ? 'Fight paused. Waiting for your opponent to reconnect…' : 'Waiting for both fighters…'
  }, [frame, opponentUsername, playing, ended, connected])
  return (
    <div className="ef-stage">
      <div className="ef-host" ref={host} />
      <div className="ef-strip">
        <span>
          {error?.matchId === matchId
            ? error.message
            : 'A/D move · W jump · S guard · Shift dodge · J punch · K kick · L rush'}
        </span>
        {!locked && !ended && (
          <button
            type="button"
            className="ac-btn ac-btn--ghost"
            disabled={!playing}
            onBlur={() => setConfirm(false)}
            onClick={() => (confirm ? onForfeit(matchId) : setConfirm(true))}
          >
            {confirm ? 'Confirm forfeit' : 'Forfeit'}
          </button>
        )}
      </div>
    </div>
  )
}
