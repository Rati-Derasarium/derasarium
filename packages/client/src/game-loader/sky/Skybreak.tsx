import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { startSky, type Finish, type FighterArt } from '@derasarium/games/energy-fight/sky'
import { usePracticeActivity } from '../usePracticeActivity'
import jade from './jade.webp'
import ember from './ember.webp'
import flare from './flare.webp'
import pilot from './pilot.webp'
import './skybreak.css'

const paths = {
  go: 'M6 3v18l15-9z',
  close: 'M4 6l2-2 6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6z',
  pause: 'M5 3h5v18H5zm9 0h5v18h-5z',
  sound:
    'M2 9h4l6-5v16l-6-5H2zm13-2a7 7 0 010 10l-1.5-1.5a5 5 0 000-7zm3.5-3.5a12 12 0 010 17L17 19a10 10 0 000-14z',
  mute: 'M2 9h4l6-5v16l-6-5H2zm12 0l1.5-1.5 3 3 3-3L23 9l-3 3 3 3-1.5 1.5-3-3-3 3L14 15l3-3z',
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
  ['blink', 'Teleport', 'K'],
  ['fire', 'Blast', 'J'],
] as const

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
  const [art, setArt] = useState<FighterArt>()
  useEffect(() => {
    let cancelled = false
    const load = async (url: string) => {
      const image = new Image()
      image.src = url
      await image.decode()
      return image
    }
    Promise.all([load(jade), load(ember), load(flare)]).then(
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
  }, [])
  const [sound, setSound] = useState(true)
  const [report, setReport] = useState<Finish | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const game = useRef<ReturnType<typeof startSky> | null>(null)
  const activity = usePracticeActivity('energy-fight')
  const playing = mode === 'playing' || mode === 'paused'
  const soundRef = useRef(sound)
  const { start, end } = activity
  useLayoutEffect(() => {
    if (!playing || !host.current || !art) return
    const failed = () => {
      end(false)
      setMode('fallback')
    }
    try {
      const controller = startSky(
        host.current,
        art,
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
  }, [art, playing, start, end])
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
            <span>Tap to fire · Hold 1.6s for a beam</span>
            <span>Click to fire · Hold 1.6s for a beam</span>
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
                  <span data-sky={name + '-label'}>{label}</span>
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
                <h2>Arena unavailable</h2>
                <p>Skybreak needs its artwork and WebGL 2. You can still play the classic arenas.</p>
                <button className="sb-go" onClick={classic}>
                  Play Classic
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
            <button className="sb-back" onClick={mode === 'fallback' && !art ? exit : leave}>
              {mode === 'fallback' && !art ? 'Exit' : 'Main menu'}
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
