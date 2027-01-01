import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { startSky, type Finish } from '@derasarium/games/energy-fight/sky'
import { usePracticeActivity } from '../usePracticeActivity'
import pilot from './pilot.webp'
import './skybreak.css'

const paths = {
  go: 'M6 3v18l15-9z',
  close: 'M4 6l2-2 6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6z',
  pause: 'M5 3h5v18H5zm9 0h5v18h-5z',
  sound:
    'M2 9h4l6-5v16l-6-5H2zm13-2a7 7 0 010 10l-1.5-1.5a5 5 0 000-7zm3.5-3.5a12 12 0 010 17L17 19a10 10 0 000-14z',
  mute: 'M2 9h4l6-5v16l-6-5H2zm12 0l1.5-1.5 3 3 3-3L23 9l-3 3 3 3-1.5 1.5-3-3-3 3L14 15l3-3z',
  punch:
    'M4 12V7a2 2 0 014 0V5a2 2 0 014 0v1a2 2 0 014 0v2a2 2 0 014 0v7l-4 4v3H8v-3l-5-5a1.7 1.7 0 012.4-2.4l3 2.4V12z',
  kick: 'M3 4l6-2 4 7 8-3 2 3-9 6-5-2 2 8-4 1z',
  blink: 'M1 4h6l7 8-7 8H1l7-8zm10 0h5l7 8-7 8h-5l7-8z',
  fire: 'M13 1L3 14h7l-1 9 12-14h-8z',
  foe: 'M2 4l6 3 4-4 4 4 6-3-2 6 1 5-6 6H9l-6-6 1-5zm4 6l1 4 4 1-1-3zm12 0l-4 2-1 3 4-1z',
}
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path fillRule="evenodd" d={paths[name]} />
    </svg>
  )
}
const actions = [
  ['blink', 'Blink', 'K'],
  ['punch', 'Punch', 'F'],
  ['kick', 'Kick', 'G'],
  ['fire', 'Blast', 'J'],
] as const

function Guide() {
  return (
    <div className="sb-guide">
      <div>
        <b>Fly</b>
        <span>Left stick or WASD</span>
      </div>
      <div>
        <b>Aim</b>
        <span>Touch the target or drag Blast. On desktop, use the mouse or arrow keys.</span>
      </div>
      <div>
        <b>Blast</b>
        <span>Tap or click for a burst. Hold until gold, then release for a beam. Space or J works too.</span>
      </div>
      <div>
        <b>Blink</b>
        <span>K or Shift jumps to a shot, along a beam, or in your flight direction.</span>
      </div>
      <div>
        <b>Melee</b>
        <span>Face a rival. Punch with F and launch them with G.</span>
      </div>
    </div>
  )
}

type Mode = 'intro' | 'help' | 'playing' | 'paused' | 'finished' | 'fallback'
export function Skybreak({
  classic,
  exit,
  invite,
}: {
  classic: () => void
  exit: () => void
  invite?: () => void
}) {
  const [mode, setMode] = useState<Mode>('intro')
  const [sound, setSound] = useState(true)
  const [report, setReport] = useState<Finish | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<ReturnType<typeof startSky> | null>(null)
  const activity = usePracticeActivity('energy-fight')
  const playing = mode === 'playing' || mode === 'paused'
  const soundRef = useRef(sound)
  const { start, end } = activity
  useLayoutEffect(() => {
    if (!playing || !host.current) return
    const failed = () => {
      end(false)
      setMode('fallback')
    }
    try {
      const controller = startSky(
        host.current,
        soundRef.current,
        (result) => {
          setReport(result)
          end(true)
          setMode('finished')
        },
        failed,
      )
      game.current = controller
      start()
      return () => {
        controller.destroy()
        game.current = null
      }
    } catch {
      failed()
    }
  }, [playing, start, end])
  useLayoutEffect(() => {
    game.current?.pause(mode === 'paused')
  }, [mode])
  useEffect(() => {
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
  }, [mode, exit])
  function toggle() {
    soundRef.current = !sound
    setSound(!sound)
    game.current?.sound(!sound)
  }
  const begin = () => {
    setReport(null)
    setMode('playing')
  }
  const leave = () => {
    end(false)
    setMode('intro')
  }
  const intro = mode === 'intro' || mode === 'finished'
  return (
    <section className={'ac-game-shell sb-shell' + (playing ? ' sb-playing' : '')} aria-label="Energy Fight">
      {playing && (
        <div className="sb-game" ref={host} inert={mode === 'paused'}>
          <div className="sb-sea" data-sky="sky" />
          <canvas data-sky="world" aria-hidden="true" />
          <canvas data-sky="front" aria-label="Skybreak flight arena" />
          <div className="sb-hud">
            <div className="sb-vitals">
              <div className="sb-mug">
                <img src={pilot} alt="" />
              </div>
              <div className="sb-gauges">
                <div>
                  <i data-sky="health" />
                </div>
                <div>
                  <i data-sky="charge" />
                </div>
              </div>
            </div>
            <strong data-sky="time" aria-label="Seconds left">
              30
            </strong>
            <div className="sb-rivals" aria-label="Rivals defeated">
              <Icon name="foe" />
              <b data-sky="count">0 / 3</b>
            </div>
          </div>
          <b className="sb-combo" data-sky="combo" />
          <div className="sb-hint" data-sky="hint">
            <span>Touch the sky to shoot · Hold for a beam</span>
            <span>Click to shoot · Hold for a beam</span>
          </div>
          <div className="sb-controls">
            <div data-key="pad" role="img" aria-label="Drag to fly">
              <i />
            </div>
            <div className="sb-shortcuts">
              <span>WASD · Fly</span>
              <span>Mouse · Aim</span>
            </div>
            <div className="sb-actions">
              {actions.map(([name, label, key]) => (
                <button type="button" key={name} data-key={name} aria-label={label} aria-keyshortcuts={key}>
                  <Icon name={name} />
                  <span>{label}</span>
                  <kbd>{key}</kbd>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {!playing && <div className="sb-sea" />}
      {intro && (
        <>
          <div className="sb-speed" />
          <img src={pilot} className="sb-pilot" alt="" draggable="false" />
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
            <button type="button" className="sb-go" onClick={begin}>
              <Icon name="go" />
              {report ? 'Fight again' : 'Start fight'}
            </button>
            <div className="sb-modes">
              {report ? (
                <button onClick={leave}>Main menu</button>
              ) : (
                <button onClick={() => setMode('help')}>Controls</button>
              )}
              <button onClick={classic}>Classic</button>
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
                <h2>3D unavailable</h2>
                <p>Skybreak needs WebGL 2. You can still play the classic arenas.</p>
                <button className="sb-go" onClick={classic}>
                  Play Classic
                </button>
              </>
            ) : (
              <>
                <h2>{mode === 'help' ? 'Flight controls' : 'Paused'}</h2>
                <Guide />
                <button className="sb-go" onClick={mode === 'paused' ? () => setMode('playing') : begin}>
                  <Icon name="go" />
                  {mode === 'help' ? 'Start fight' : 'Resume fight'}
                </button>
              </>
            )}
            <button className="sb-back" onClick={leave}>
              Main menu
            </button>
          </section>
        </div>
      )}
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
              onClick={toggle}
            >
              <Icon name={sound ? 'sound' : 'mute'} />
            </button>
            <button type="button" aria-label="Exit" title="Exit" onClick={exit}>
              <Icon name="close" />
            </button>
          </>
        )}
      </nav>
    </section>
  )
}
