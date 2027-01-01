import { useLayoutEffect, useRef, useState } from 'react'
import { EnergyArena } from '@derasarium/games/energy-fight'
import {
  ENERGY_BOUNDS,
  ENERGY_HZ,
  type EnergyState,
  neutralEnergy,
  type EnergyInput,
  type EnergyStatePayload,
  type EnergyEndedPayload,
  type EnergyErrorPayload,
  type EnergyInputPayload,
} from '@derasarium/shared'
import './energy.css'

// Render motion between committed frames. Never predict damage, blink, charge,
// collisions, clock or outcomes. Stop after one normal publication interval.
function presentEnergy(state: EnergyState, elapsedMs: number): EnergyState {
  const steps = Math.min(3, Math.max(0, elapsedMs * ENERGY_HZ / 1000))
  if (state.done || !steps) return state
  const { left, right, top, bottom } = ENERGY_BOUNDS
  const glide = (f: EnergyState['fighters'][number]) => ({
    ...f,
    x: Math.max(left, Math.min(right, f.x + f.vx * steps)),
    y: Math.max(top, Math.min(bottom, f.y + f.vy * steps)),
  })
  return {
    ...state,
    fighters: [glide(state.fighters[0]), glide(state.fighters[1])],
    bolts: state.bolts.map(p => ({ ...p, x: p.x + p.vx * steps, y: p.y + p.vy * steps })),
  }
}

type Props = {
  match: { matchId: string; opponentUsername: string }
  state: EnergyStatePayload | null
  ended: EnergyEndedPayload | null
  error: EnergyErrorPayload | null
  connected: boolean
  locked: boolean
  onSubmit: (message: EnergyInputPayload) => void
  onSync: (matchId: string) => void
  onForfeit: (matchId: string) => void
}
export function EnergyMatch({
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
  const arena = useRef<EnergyArena | null>(null)
  const seq = useRef(0)
  const [confirm, setConfirm] = useState(false)
  const frame = ended?.matchId === matchId ? ended : state?.matchId === matchId ? state : null
  // During a rolling deployment an older server may still use the smaller arena.
  const compatible = !frame || Array.isArray(frame.state.bursts)
  const playing = connected && !locked && !ended && !!frame && compatible && !frame.recovering
  const live = useRef(false)
  const latest = useRef<{ frame: EnergyStatePayload; received: number; name: string } | null>(null)
  useLayoutEffect(() => {
    let last = 0,
      input = neutralEnergy()
    function send() {
      if (!live.current) return
      onSubmit({ matchId, seq: ++seq.current, input })
      last = performance.now()
    }
    let pending = false
    const view = new EnergyArena(host.current!, (value: EnergyInput) => {
      const edge = value.fire !== input.fire || value.blink !== input.blink ||
        !!value.punch !== !!input.punch || !!value.kick !== !!input.kick ||
        !!(value.x || value.y) !== !!(input.x || input.y)
      input = value
      pending = !edge && performance.now() - last < 32
      if (!pending) send()
    })
    arena.current = view
    let animation = 0
    function render(now: number) {
      const saved = latest.current
      if (saved && live.current) {
        const { frame, received, name } = saved
        view.show(presentEnergy(frame.state, now - received), frame.seat, name)
      }
      animation = requestAnimationFrame(render)
    }
    animation = requestAnimationFrame(render)
    const timer = window.setInterval(() => {
      if (performance.now() - last >= (pending ? 32 : 100)) {
        pending = false
        send()
      }
    }, 16)
    return () => {
      cancelAnimationFrame(animation)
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
    latest.current = frame && playing ? { frame, received: performance.now(), name: opponentUsername } : null
    if (frame && compatible) {
      seq.current = Math.max(seq.current, frame.seq)
      if (!playing) view.show(frame.state, frame.seat, opponentUsername)
    }
    if (!playing) {
      view.panel.textContent = !compatible ? 'Energy Fight is updating. Reopen the game in a moment.'
        : ended ? 'Duel complete'
        : !connected ? 'Reconnecting…'
        : frame?.recovering ? 'Fight paused. Waiting for your opponent to reconnect…'
        : 'Waiting for both fighters…'
    }
  }, [frame, opponentUsername, playing, ended, connected, compatible])
  return (
    <div className="ef-stage ef-stage--energy">
      <div className="ef-host" ref={host} />
      <div className="ef-strip">
        <span>{error?.matchId === matchId ? error.message : 'Aim with mouse, arrows or drag Blast · Blink to your shot · F punch · G kick'}</span>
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
