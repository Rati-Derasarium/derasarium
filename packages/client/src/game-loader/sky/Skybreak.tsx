import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  loadFighterArt,
  pilotPortrait,
  startSky,
  type Finish,
  type FighterArt,
} from '@derasarium/games/energy-fight/sky'

const paths = {
  go: 'M6 3v18l15-9z',
  close: 'M4 6l2-2 6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6z',
  pause: 'M5 3h5v18H5zm9 0h5v18h-5z',
  sound:
    'M2 9h4l6-5v16l-6-5H2zm13-2a7 7 0 010 10l-1.5-1.5a5 5 0 000-7zm3.5-3.5a12 12 0 010 17L17 19a10 10 0 000-14z',
  mute: 'M2 9h4l6-5v16l-6-5H2zm12 0l1.5-1.5 3 3 3-3L23 9l-3 3 3 3-1.5 1.5-3-3-3 3L14 15l3-3z',
  fire: 'M13 1L3 14h7l-1 9 12-14h-8z',
}
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path fillRule="evenodd" d={paths[name]} />
    </svg>
  )
}

function Guide() {
  return (
    <div className="sb-guide">
      <div>
        <b>Fly</b>
        <span>Use the stick or WASD. The map shows your position in green.</span>
      </div>
      <div>
        <b>Aim</b>
        <span>Touch the target or drag Blast. On desktop, use the mouse or arrow keys.</span>
      </div>
      <div>
        <b>Blast</b>
        <span>Tap or click for a fireball. Space or J also fires.</span>
      </div>
      <div>
        <b>Teleport</b>
        <span>
          Use Teleport, K or Shift to jump to your ball, its blue marker or along a beam. Otherwise, dash.
        </span>
      </div>
      <div>
        <b>Beam</b>
        <span>Hold Blast for 1.6 seconds until gold. Release and aim to sweep the beam.</span>
      </div>
    </div>
  )
}

type Mode = 'intro' | 'help' | 'playing' | 'paused' | 'finished' | 'fallback'
type SkybreakProps = {
  exit: () => void
  invite?: () => void
  onStart?: () => void
  onEnd: (completed: boolean) => void
  embedded?: boolean
  paused?: boolean
  sound?: boolean
}

export function Skybreak({
  exit,
  invite,
  onStart,
  onEnd,
  embedded = false,
  paused = false,
  sound: hostSound,
}: SkybreakProps) {
  const [mode, setMode] = useState<Mode>('intro')
  const [art, setArt] = useState<FighterArt>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    loadFighterArt().then(
      (frames) => {
        if (!cancelled) setArt(frames)
      },
      () => {
        if (!cancelled) setMode('fallback')
      },
    )
    return () => {
      cancelled = true
    }
  }, [attempt])
  const [localSound, setSound] = useState(true)
  const sound = hostSound ?? localSound
  const [report, setReport] = useState<Finish | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<ReturnType<typeof startSky> | null>(null)
  const playing = mode === 'playing' || mode === 'paused'
  const soundRef = useRef(sound)
  const suspended = paused || mode === 'paused'
  useLayoutEffect(() => {
    soundRef.current = sound
    game.current?.sound(sound)
  }, [sound])
  useLayoutEffect(() => {
    if (!playing || !host.current || !art) return
    const failed = () => {
      onEnd(false)
      setMode('fallback')
    }
    try {
      const controller = startSky(
        host.current,
        art,
        soundRef.current,
        (result) => {
          setReport(result)
          onEnd(true)
          setMode('finished')
        },
        failed,
      )
      game.current = controller
      onStart?.()
      return () => {
        controller.destroy()
        game.current = null
      }
    } catch {
      failed()
    }
  }, [art, playing, onStart, onEnd])
  useLayoutEffect(() => {
    game.current?.pause(suspended)
  }, [playing, suspended])
  useEffect(() => {
    if (embedded) return
    const esc = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.repeat) return
      e.stopPropagation()
      if (mode === 'playing') setMode('paused')
      else if (mode === 'paused') setMode('playing')
      else if (mode === 'help') setMode('intro')
      else exit()
    }
    const stop = () => {
      if (mode === 'playing') setMode('paused')
    }
    const hide = () => {
      if (document.hidden) stop()
    }
    window.addEventListener('blur', stop)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('blur', stop)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('keydown', esc, true)
    }
  }, [mode, exit, embedded])
  function retry() {
    if (art) setMode('playing')
    else {
      setMode('intro')
      setAttempt((n) => n + 1)
    }
  }
  const begin = () => {
    setReport(null)
    setMode('playing')
  }
  const leave = () => {
    onEnd(false)
    setReport(null)
    setMode('intro')
  }
  const intro = mode === 'intro' || mode === 'finished'
  return (
    <section className={'ac-game-shell sb-shell' + (playing ? ' sb-playing' : '')} aria-label="Energy Fight">
      {playing && <div className="sb-game" ref={host} inert={suspended} />}
      {!playing && <div className="sb-sea" />}
      {intro && (
        <>
          <div className="sb-speed" />
          <img src={pilotPortrait} className="sb-pilot" alt="" draggable="false" />
          <div className="sb-intro">
            <div className="sb-eyebrow">
              <Icon name="fire" /> Energy Fight
            </div>
            <h1>
              {report ? (
                report.result === 'win' ? (
                  'Victory'
                ) : report.result === 'timeout' ? (
                  'Time up'
                ) : (
                  'Knockout'
                )
              ) : (
                <>
                  <span>Sky</span>break
                </>
              )}
            </h1>
            <p>
              {report
                ? report.kills + ' of 3 defeated · ' + report.hp + ' HP · ' + report.seconds + 's left'
                : 'Defeat three rivals in 30 seconds.'}
            </p>
            <button type="button" className="sb-go" disabled={!art} onClick={begin}>
              <Icon name="go" />
              {!art ? 'Loading…' : report ? 'Fight again' : 'Start fight'}
            </button>
            <div className="sb-modes">
              {report ? (
                <button onClick={leave}>Main menu</button>
              ) : (
                <button onClick={() => setMode('help')}>Controls</button>
              )}
              {invite && !report && <button onClick={invite}>Invite a friend</button>}
            </div>
          </div>
        </>
      )}
      {(mode === 'help' || mode === 'paused' || mode === 'fallback') && (
        <div className="sb-curtain">
          <section className="sb-panel" aria-label="Fight options">
            {mode === 'fallback' ? (
              <>
                <h2>Arena unavailable</h2>
                <p>
                  {art
                    ? 'The arena needs WebGL 2. Try starting the fight again.'
                    : 'The fighter artwork couldn’t load. Try loading it again.'}
                </p>
                <button type="button" className="sb-go" onClick={retry}>
                  Retry
                </button>
              </>
            ) : (
              <>
                <h2>{mode === 'help' ? 'Flight controls' : 'Paused'}</h2>
                <Guide />
                <button
                  className="sb-go"
                  disabled={!art}
                  onClick={mode === 'paused' ? () => setMode('playing') : begin}
                >
                  <Icon name="go" />
                  {mode === 'help' ? 'Start fight' : 'Resume fight'}
                </button>
              </>
            )}
            <button className="sb-back" onClick={mode === 'fallback' ? exit : leave}>
              {mode === 'fallback' ? 'Exit' : 'Main menu'}
            </button>
          </section>
        </div>
      )}
      {!embedded && mode !== 'fallback' && (
        <nav className="sb-options" aria-label="Game controls">
          {mode === 'playing' ? (
            <button type="button" aria-label="Pause" title="Pause" onClick={() => setMode('paused')}>
              <Icon name="pause" />
            </button>
          ) : (
            <>
              <button
                type="button"
                aria-label={sound ? 'Mute' : 'Enable sound'}
                title={sound ? 'Mute' : 'Enable sound'}
                onClick={() => setSound(!sound)}
              >
                <Icon name={sound ? 'sound' : 'mute'} />
              </button>
              <button type="button" aria-label="Exit" title="Exit" onClick={exit}>
                <Icon name="close" />
              </button>
            </>
          )}
        </nav>
      )}
    </section>
  )
}
