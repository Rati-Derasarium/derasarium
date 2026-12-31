import { useLayoutEffect, useRef, useState } from 'react'
import { RpsArena } from '@derasarium/games/rock-paper-scissors'
import { RPS_MAX_ROUNDS } from '@derasarium/shared'
import type { RpsStatePayload, RpsSubmitPayload, RpsEndedPayload, RpsErrorPayload } from '@derasarium/shared'
import './rps.css'

type Props = {
  match: { matchId: string; opponentUsername: string }
  connected: boolean
  locked: boolean
  state: RpsStatePayload | null
  ended: RpsEndedPayload | null
  error: RpsErrorPayload | null
  onSync: (id: string) => void
  onSubmit: (move: RpsSubmitPayload) => void
  onForfeit: (id: string) => void
}

export function RpsMatch(props: Props) {
  const {
    match: { matchId, opponentUsername },
    connected,
    locked,
    onSync,
    onForfeit,
  } = props
  const state = props.state?.matchId === matchId ? props.state : null
  const ended = props.ended?.matchId === matchId ? props.ended : null
  const error = props.error?.matchId === matchId ? props.error : null
  const host = useRef<HTMLDivElement>(null)
  const current = useRef(props)
  const arena = useRef<RpsArena | null>(null)
  const expires = useRef(0)
  const [confirm, setConfirm] = useState(false)
  const [revealed, setRevealed] = useState(0)
  useLayoutEffect(() => {
    current.current = props
  })
  useLayoutEffect(() => {
    const view = new RpsArena(host.current!, opponentUsername, (sign) => {
      const p = current.current
      if (p.connected && !p.locked && !p.ended && p.state?.matchId === matchId && !p.state.yourSign) {
        p.onSubmit({ matchId, round: p.state.round, sign })
      }
    })
    arena.current = view
    return () => {
      view.destroy()
      arena.current = null
    }
  }, [matchId, opponentUsername])
  useLayoutEffect(() => {
    if (connected && !locked && !ended) onSync(matchId)
  }, [matchId, connected, onSync, locked, ended])
  useLayoutEffect(() => {
    if (state) expires.current = performance.now() + state.deadlineAt - state.serverTime
  }, [state])
  // Keep the last completed throw visible briefly, even if the rival locks in again immediately.
  const last = state?.lastRound?.round ?? 0
  useLayoutEffect(() => {
    if (!last || ended) return
    const timer = window.setTimeout(() => setRevealed(last), 1300)
    return () => window.clearTimeout(timer)
  }, [last, ended])
  useLayoutEffect(() => {
    const view = arena.current!
    const frame = ended ?? state
    if (!frame) {
      view.show({
        round: 1,
        you: 0,
        rival: 0,
        disabled: true,
        message: connected ? 'Joining duel…' : 'Reconnecting…',
      })
      return
    }
    const aborted = ended?.reason === 'inactivity' || (ended?.reason === 'disconnect' && !ended.winnerId)
    const interrupted = ended?.reason === 'forfeit' || ended?.reason === 'disconnect'
    const result = !interrupted && (ended || last > revealed) ? frame.lastRound : null
    const caption =
      ended?.reason === 'round-limit'
        ? 'Round limit reached'
        : ended?.reason === 'disconnect'
          ? 'Connection lost'
          : ended?.reason === 'forfeit'
            ? ended.outcome === 'win'
              ? 'Your opponent forfeited'
              : 'You forfeited'
            : !result && !frame.yourSign && frame.round === RPS_MAX_ROUNDS
              ? 'Last round · Highest score wins'
              : undefined
    const message = ended
      ? ended.outcome === 'tie'
        ? 'Draw'
        : ended.outcome === 'win'
          ? 'You win!'
          : 'Match lost'
      : !connected
        ? 'Reconnecting…'
        : locked
          ? 'Match complete'
          : !result && !frame.yourSign && frame.opponentLocked
            ? 'Opponent locked in'
            : undefined
    view.show({
      round: frame.round,
      you: frame.yourScore,
      rival: frame.opponentScore,
      result,
      message: aborted ? 'Match cancelled' : message,
      caption,
      picked: frame.yourSign,
      disabled: locked || !connected,
      finished: !!ended,
    })
    if (ended || !connected || locked) {
      view.clock(null)
      return
    }
    const until = expires.current
    const update = () => {
      const seconds = Math.max(0, Math.ceil((until - performance.now()) / 1000))
      view.clock(seconds)
      if (!seconds) view.enabled(false)
    }
    update()
    const timer = window.setInterval(update, 200)
    return () => window.clearInterval(timer)
  }, [state, ended, last, revealed, connected, locked, error, opponentUsername])
  return (
    <div className="rps-stage">
      <div className="rps-board" ref={host} />
      {error && !ended && <p role="alert">{error.message}</p>}
      {!locked && !ended && (
        <button
          type="button"
          disabled={!connected}
          className="ac-btn ac-btn--ghost"
          onBlur={() => setConfirm(false)}
          onClick={() => (confirm ? onForfeit(matchId) : setConfirm(true))}
        >
          {confirm ? 'Confirm forfeit' : 'Forfeit'}
        </button>
      )}
    </div>
  )
}
