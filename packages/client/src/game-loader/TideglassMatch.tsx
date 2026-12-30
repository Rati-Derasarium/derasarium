import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { TideglassModule } from '@derasarium/games/tideglass'
import type {
  TideglassEndedPayload,
  TideglassErrorPayload,
  TideglassStatePayload,
  TideglassSubmitPayload,
} from '@derasarium/shared'
import './tideglass.css'

type Props = {
  match: { matchId: string; seed: number }
  state: TideglassStatePayload | null
  ended: TideglassEndedPayload | null
  error: TideglassErrorPayload | null
  connected: boolean
  locked?: boolean
  onSubmit: (payload: TideglassSubmitPayload) => void
  onForfeit: (matchId: string) => void
  onSync: (matchId: string) => void
}

export function TideglassMatch(props: Props) {
  const { match: { matchId, seed }, state, ended, error, connected, locked } = props
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<TideglassModule | null>(null)
  const shown = useRef<TideglassStatePayload | null>(null)
  const beforeReconnect = useRef<TideglassStatePayload | null | undefined>(undefined)
  const latest = useRef(props)
  latest.current = props
  const [mounted, setMounted] = useState<TideglassModule | null>(null)
  const [failed, setFailed] = useState(false)
  const [restoring, setRestoring] = useState(false)

  useEffect(() => {
    if (!connected) return
    latest.current.onSync(matchId)
  }, [matchId, connected])

  useEffect(() => {
    let disposed = false
    setFailed(false)
    void import('@derasarium/games/tideglass').then(({ TideglassModule }) => {
      if (disposed || !host.current) return
      const module = new TideglassModule()
      game.current = module
      module.configure({
        submit: payload => {
          const current = latest.current
          const frame = current.state
          if (current.match.matchId !== matchId || payload.matchId !== matchId
            || !current.connected || current.locked || current.ended?.matchId === matchId
            || frame?.matchId !== matchId || frame.phase !== 'playing'
            || frame.round !== payload.round || shown.current?.round !== frame.round
            || beforeReconnect.current !== undefined) return
          current.onSubmit(payload)
        },
        sync: () => {
          const current = latest.current
          if (current.connected && current.match.matchId === matchId) current.onSync(matchId)
        },
        onExit: () => {
          const current = latest.current
          if (current.connected && !current.locked && beforeReconnect.current === undefined && current.match.matchId === matchId
            && current.ended?.matchId !== matchId && current.state?.phase !== 'ended') {
            current.onForfeit(matchId)
          }
        },
      })
      module.init(host.current, 'match', null, seed)
      module.start()
      setMounted(module)
    }).catch(() => {
      if (!disposed) setFailed(true)
    })
    return () => {
      disposed = true
      shown.current = null
      beforeReconnect.current = undefined
      game.current?.destroy()
      game.current = null
    }
  }, [matchId, seed])

  useLayoutEffect(() => {
    if (!mounted || mounted !== game.current) return
    const finished = ended?.matchId === matchId
    if (!connected) beforeReconnect.current = state
    if (connected && beforeReconnect.current !== undefined && state?.matchId === matchId && state !== beforeReconnect.current) {
      beforeReconnect.current = undefined
    }
    if (state?.matchId === matchId) {
      shown.current = state
      if (finished) {
        const yours = state.yourSeat === 'p1' ? ended.scoreP1 : ended.scoreP2
        const theirs = state.yourSeat === 'p1' ? ended.scoreP2 : ended.scoreP1
        mounted.receiveDuel({ ...state, phase: 'ended', score: yours, opponentScore: theirs })
      } else {
        mounted.receiveDuel(state)
      }
    }
    if (error?.matchId === matchId && !finished) {
      mounted.rejectDuel(error)
    }
    const awaitingFrame = beforeReconnect.current !== undefined
    setRestoring(awaitingFrame)
    mounted.setLocked(Boolean(locked || !connected || finished || awaitingFrame))
  }, [mounted, matchId, state, ended, error, connected, locked])

  return (
    <div className="tideglass-host" ref={host}>
      <div className="tideglass-connection" role="status" aria-atomic="true">
        {!failed && !locked && ended?.matchId !== matchId && state?.phase !== 'ended' && (!connected || restoring) && (
          <span>{connected ? 'Restoring the chart…' : 'Reconnecting to the duel…'}</span>
        )}
      </div>
      {failed ? <p className="tideglass-load-error" role="alert">Tideglass could not start. Refresh to reconnect.</p>
        : !mounted && <p className="tideglass-load-error" role="status">Loading Tideglass…</p>}
    </div>
  )
}
