import { StadiumAudio } from '@derasarium/games/penalty-clash/audio'
import { PenaltyClashEngine, sampleShotPosition } from '@derasarium/games/penalty-clash/engine'
import { Stadium } from '@derasarium/games/penalty-clash/scene'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ArcadeResult, SoundButton, Stats } from './common'
import { useFrame, useSound, type ArcadeRunProps } from './runtime'

const centerAim = { x: 0, y: 0.48 }
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const targetXs = [-0.72, 0, 0.72]
const targetYs = [0.77, 0.26]
const columns = ['left', 'center', 'right']
const rows = ['high', 'low']

const outcomeLabels = {
  goal: 'Goal',
  saved: 'Saved',
  fingertip_save: 'Fingertip save',
  post: 'Off the post',
  crossbar: 'Off the bar',
  wide: 'Off target',
} as const

type EngineState = PenaltyClashEngine['state']

function snapshot(state: EngineState) {
  const powerSeconds = (state.releaseAtMs ?? state.serverTimeMs) - (state.chargeAtMs ?? state.serverTimeMs)
  const runSeconds = state.releaseAtMs === null ? 0 : state.serverTimeMs - state.releaseAtMs
  return {
    phase: state.phase,
    kick: state.kickIndex,
    shooting: state.shooterSeat === 'p1',
    suddenDeath: state.suddenDeath,
    round: state.roundNumber,
    regulation: state.regulationKicks,
    seconds: Math.max(0, Math.ceil((state.phaseDeadlineMs - state.serverTimeMs) / 1000)),
    yourGoals: state.you.goals,
    rivalGoals: state.opponent.goals,
    saves: state.you.saves,
    perfect: state.you.perfectShots,
    winner: state.winnerSeat,
    locked: state.yourDiveLocked,
    stance: state.keeperStanceX,
    charging: state.chargeAtMs !== null,
    released: state.releaseAtMs !== null,
    power: clamp(powerSeconds / 1100),
    run: clamp(runSeconds / 1000),
    last: state.lastKick,
  }
}

export default function PenaltyClash(props: ArcadeRunProps) {
  const { paused, seed } = props
  const [engine] = useState(() => new PenaltyClashEngine(seed))
  const [view, setView] = useState(() => snapshot(engine.state))
  const [started, setStarted] = useState(false)
  const startedRef = useRef(false)
  const reduced = useRef<MediaQueryList | null>(null)
  const [aim, setAim] = useState(centerAim)
  const selected = useRef(centerAim)
  const host = useRef<HTMLDivElement>(null)
  const stadium = useRef<Stadium | null>(null)
  const pointer = useRef<number | null>(null)
  const redrawAt = useRef(0)
  const over = view.phase === 'ended'
  const running = started && !paused && !over
  const shoot = running && view.shooting && view.phase === 'aiming'
  const keep = running && !view.shooting && !view.locked && (view.phase === 'aiming' || view.phase === 'flight')
  const sound = useSound(!running, () => {
    const audio = new StadiumAudio()
    audio.volume(0.26, 0.7)
    return audio
  }, audio => audio.dispose())

  const paint = useCallback((minimalMotion: boolean) => {
    const state = engine.state
    const view = snapshot(state)
    const replay = view.phase === 'replay'
      ? clamp((state.serverTimeMs - state.phaseStartedAtMs) / Math.max(1, state.phaseDeadlineMs - state.phaseStartedAtMs))
      : 0
    const record = view.phase === 'result' || view.phase === 'replay' ? view.last : null
    const ball = record && !record.timedOut
      ? sampleShotPosition(record.trajectory, view.phase === 'replay' ? Math.min(1, replay * 1.14) : 1)
      : state.ball ?? null
    const dive = state.keeperMotion ?? (record && !record.timedOut
      ? { x: record.diveReachX, y: record.diveReachY, t: 1 }
      : null)
    stadium.current?.draw({
      phase: view.phase, keeper: !view.shooting, home: view.shooting, stance: view.stance,
      aim: view.shooting && view.phase === 'aiming' && startedRef.current ? selected.current : null,
      power: view.power,
      run: view.shooting ? clamp(view.run / 0.6) : clamp((state.serverTimeMs - (state.releaseAtMs ?? state.serverTimeMs)) / 600),
      ball, dive, record, replay, reduced: minimalMotion, won: view.winner === 'p1',
    })
  }, [engine])

  useLayoutEffect(() => {
    const element = host.current
    if (!element || over) return
    const scene = new Stadium(element)
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)')
    stadium.current = scene
    paint(true)
    const observer = new ResizeObserver(() => paint(true))
    observer.observe(element)
    return () => {
      observer.disconnect()
      scene.dispose()
      stadium.current = null
    }
  }, [over, paint])

  const cancelCharge = useCallback((pointerId: number | null) => {
    if (pointerId === null || pointer.current !== pointerId) return
    pointer.current = null
    const state = engine.state
    if (state.chargeAtMs === null || state.releaseAtMs !== null) return
    state.chargeAtMs = null
    setView(snapshot(state))
  }, [engine])

  useLayoutEffect(() => {
    if (!running) cancelCharge(pointer.current)
  }, [cancelCharge, running])

  useFrame(running, (seconds) => {
    if (engine.gameOver) return
    const phase = engine.state.phase
    const kick = engine.kickIndex
    engine.update(seconds)
    const changed = phase !== engine.state.phase
    if (engine.kickIndex !== kick) {
      selected.current = centerAim
      setAim(centerAim)
    }
    if (changed) {
      if (engine.state.phase === 'flight') sound.audio.current?.play('kick')
      if (engine.state.phase === 'aiming') sound.audio.current?.play('whistle')
      if (engine.state.phase === 'result') {
        const result = engine.state.lastKick?.outcome
        sound.audio.current?.play(result === 'goal' ? 'goal' : result?.includes('save') ? 'save' : result === 'post' || result === 'crossbar' ? 'post' : 'miss')
      }
    }
    paint(reduced.current?.matches ?? false)
    if (changed || engine.state.serverTimeMs >= redrawAt.current) {
      redrawAt.current = engine.state.serverTimeMs + 30
      setView(snapshot(engine.state))
    }
  })

  function act(action: 'charge' | 'release' | 'strike' | 'dive' | 'stance' | 'skip', point = selected.current) {
    if (!running) return
    const phase = engine.state.phase
    sound.unlock()?.unlock()
    engine.act(action, point.x, point.y)
    if (action === 'release') sound.audio.current?.play('step')
    if (action === 'strike' && phase !== engine.state.phase) sound.audio.current?.play('kick')
    setView(snapshot(engine.state))
  }

  function aimAt(point: typeof centerAim) {
    if (keep) act('dive', point)
    else if (shoot && !view.released) {
      selected.current = point
      setAim(point)
    }
  }

  if (over) {
    const won = view.winner === 'p1'
    return (
      <ArcadeResult title={won ? 'You won the shootout' : 'Shootout complete'}
        showTrophy={won} stats={ [['You', view.yourGoals], ['Rival', view.rivalGoals], ['Saves', view.saves]] } {...props}>
        <p>{won ? `${view.perfect} perfect ${view.perfect === 1 ? 'strike' : 'strikes'}.` : 'Your rival won the shootout.'}</p>
      </ArcadeResult>
    )
  }

  const outcome = view.last?.timedOut ? 'Kick timed out' : view.last ? outcomeLabels[view.last.outcome] : ''
  const contact = view.run >= 0.544 && view.run <= 0.656
  const striking = view.released && shoot

  return (
    <div className="arcade-work arcade-work--penalty">
      <Stats stats={ [['You', view.yourGoals], ['Rival', view.rivalGoals], [view.suddenDeath ? 'Tiebreak' : 'Round', view.suddenDeath ? view.round - view.regulation : `${view.round}/${view.regulation}`]] } />
      <div className="arcade-stage arcade-penalty-stage" aria-label="Penalty shootout pitch" onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        const point = stadium.current?.point(event.clientX, event.clientY)
        if (point) aimAt(point)
      }}>
        <div className="arcade-stadium" ref={host} />
        {!started ? (
          <div className="arcade-stage-overlay">
            <button className="mobile-btn mobile-btn--primary" type="button" disabled={paused} onClick={() => {
              startedRef.current = true
              setStarted(true)
            }}>
              Start shootout
            </button>
          </div>
        ) : (
          <div className="arcade-penalty-status" role="status">
            {view.phase === 'aiming' ? (view.shooting ? 'Your kick' : 'Your save')
              : view.phase === 'flight' ? (view.shooting ? 'Shot away' : 'Dive now')
              : view.phase === 'replay' ? 'Replay' : outcome}
          </div>
        )}
      </div>
      <div className="arcade-controls arcade-penalty-controls">
        {!started ? <p className="arcade-hint">Take five kicks each. Shoot, then defend against the rival.</p> : (
          <>
            {view.phase === 'aiming' && view.shooting && (
              <>
                <p className="arcade-hint">
                  {striking ? 'Tap Strike when the meter reaches gold.' : 'Tap the goal to aim. Hold and release to set power.'}
                </p>
                <div className="arcade-penalty-meter" role="meter" aria-label={view.released ? 'Strike timing' : 'Shot power'}
                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((view.released ? view.run : view.power) * 100)}
                  data-strike={view.released || undefined}>
                  <span style={{ inlineSize: `${(view.released ? view.run : view.power) * 100}%` }} />
                </div>
                <button type="button" data-penalty-fire className="mobile-btn mobile-btn--primary"
                  data-contact={contact || undefined} disabled={!shoot} onContextMenu={event => event.preventDefault()}
                  onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    pointer.current = event.pointerId
                    if (engine.state.releaseAtMs !== null) act('strike')
                    else if (engine.state.chargeAtMs === null) act('charge')
                  }}
                  onPointerUp={event => {
                    if (pointer.current !== event.pointerId) return
                    pointer.current = null
                    if (engine.state.releaseAtMs === null) act('release')
                  }}
                  onLostPointerCapture={event => cancelCharge(event.pointerId)}
                  onPointerCancel={event => cancelCharge(event.pointerId)}
                  onClick={event => {
                    if (event.detail !== 0) return
                    act(view.released ? 'strike' : view.charging ? 'release' : 'charge')
                  }}>
                  {view.released ? 'Strike' : view.charging ? 'Release' : 'Hold for power'}
                </button>
              </>
            )}
            {!view.shooting && (view.phase === 'aiming' || view.phase === 'flight') && (
              <>
                <p className="arcade-hint">{view.locked ? 'Dive committed.' : 'Tap the goal or a zone to dive.'}</p>
                {view.phase === 'aiming' && !view.locked && (
                  <label className="arcade-penalty-stance">
                    Position keeper
                    <input type="range" min={-65} max={65} value={Math.round(view.stance * 100)} disabled={paused}
                      onChange={event => act('stance', { x: Number(event.currentTarget.value) / 100, y: 0.34 })} />
                  </label>
                )}
              </>
            )}
            {((view.shooting && view.phase === 'aiming' && !view.released)
              || (!view.shooting && (view.phase === 'aiming' || view.phase === 'flight') && !view.locked)) && (
              <div className="arcade-penalty-zones" role="group" aria-label={view.shooting ? 'Aim at goal' : 'Dive at goal'}>
                {targetYs.flatMap((y, row) => targetXs.map((x, column) => (
                  <button key={`${x}:${y}`} type="button" className="mobile-btn"
                    disabled={paused} aria-pressed={view.shooting ? aim.x === x && aim.y === y : undefined}
                    onClick={() => aimAt({ x, y })}>{rows[row]} {columns[column]}</button>
                )))}
              </div>
            )}
            {view.phase === 'aiming' && view.shooting && (
              <p className="arcade-hint"><strong>{view.seconds}s</strong> to take the kick</p>
            )}
            {view.phase === 'replay' && (
              <button type="button" className="mobile-btn" disabled={paused} onClick={() => act('skip')}>Skip replay</button>
            )}
          </>
        )}
        <SoundButton {...sound} disabled={paused} />
      </div>
    </div>
  )
}
