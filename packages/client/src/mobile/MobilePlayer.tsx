import createSudoku from '@derasarium/games/competitive-sudoku'
import { Component, lazy, Suspense, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import BrandLockup from '../components/BrandLockup'
import { ChevronRightIcon, PlayIcon, TrophyIcon, UserIcon, UsersIcon } from '../components/icons'
import { SudokuBoard } from '../game-loader/SudokuBoard'
import { SudokuTime } from '../game-loader/SudokuMatch'
import OfflineTower from './OfflineTower'
import RoundResult from './RoundResult'
import './mobile-player.css'

import { games, categories, type Category, type Game } from './catalog'

const OfflineBoards = lazy(() => import('./boards'))
const OfflineArcade = lazy(() => import('./arcade'))
const OfflineLexi = lazy(() => import('./puzzles/OfflineLexi'))
const OfflineSpot = lazy(() => import('./puzzles/OfflineSpot'))

class GameBoundary extends Component<{ children: ReactNode; onLibrary: () => void; onFinish: () => void }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFinish() }
  render() {
    if (!this.state.failed) return this.props.children
    return <section className="mobile-loading" role="alert">
      <p>This game couldn’t open. If you installed it from the web, reopen the app online.</p>
      <button type="button" className="mobile-btn" onClick={this.props.onLibrary}>Back to games</button>
    </section>
  }
}

type Overlay = 'pause' | 'leave' | null
type RoundActions = { onFinish: () => void; onReplay: () => void; onLibrary: () => void }

const nextSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

function OfflineSudoku({ seed, paused, onFinish, onReplay, onLibrary }: RoundActions & { seed: number; paused: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [model] = useState(createSudoku)
  const [grid, setGrid] = useState(() => model.snapshot())

  useLayoutEffect(() => {
    model.init(host.current!, 'practice', null, seed)
    setGrid(model.snapshot())
    return () => model.destroy()
  }, [model, seed])

  useLayoutEffect(() => {
    if (paused || grid?.solvedMs != null) return
    model.start()
    const timer = window.setInterval(() => setGrid(model.snapshot()), 200)
    return () => {
      window.clearInterval(timer)
      model.pause()
    }
  }, [model, paused, grid?.solvedMs])

  function enter(cell: number, digit: number) {
    model.enter(cell, digit)
    const next = model.snapshot()
    setGrid(next)
    if (next?.solvedMs != null) onFinish()
  }

  return (
    <div className="mobile-sudoku" ref={host}>
      {grid && (grid.solvedMs === null ? (
        <SudokuBoard {...grid} durationMs={null} locked={paused} onEntry={enter} />
      ) : (
        <RoundResult title="Grid solved" onReplay={onReplay} onLibrary={onLibrary} replayLabel="New puzzle">
          <p className="mobile-result__label">Adjusted time</p>
          <SudokuTime {...grid} />
        </RoundResult>
      ))}
    </div>
  )
}

function RoundDialog({ overlay, close, confirm }: {
  overlay: Overlay
  close: () => void
  confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const resume = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (overlay) {
      if (!element.open) element.showModal()
      resume.current?.focus({ preventScroll: true })
    } else if (element.open) {
      element.close()
    }
  }, [overlay])

  const leaving = overlay === 'leave'
  return (
    <dialog
      ref={dialog}
      className="mobile-dialog"
      aria-labelledby="mobile-dialog-title"
      aria-describedby="mobile-dialog-detail"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <h2 id="mobile-dialog-title">{leaving ? 'Leave this game?' : 'Game paused'}</h2>
      <p id="mobile-dialog-detail">{leaving ? 'Your current run will end.' : 'Resume when you’re ready.'}</p>
      <div className="mobile-dialog__actions">
        <button type="button" ref={resume} className="mobile-btn mobile-btn--primary" onClick={close}>
          {leaving ? 'Keep playing' : 'Resume'}
        </button>
        {leaving && <button type="button" className="mobile-btn" onClick={confirm}>Leave game</button>}
      </div>
    </dialog>
  )
}

export type OnlineTab = 'play' | 'tournaments' | 'account'
type OpenOnline = (tab: OnlineTab) => Promise<void>

function OnlineMenu({ openOnline }: { openOnline: OpenOnline }) {
  const [connected, setConnected] = useState(navigator.onLine)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const update = () => setConnected(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  async function open(tab: OnlineTab) {
    setOpening(true)
    setFailed(false)
    try { await openOnline(tab) }
    catch { setFailed(true) }
    finally { setOpening(false) }
  }

  return <>
    <nav aria-label="Online play" className="mobile-online-links">
      {([
        ['play', 'Play online', UsersIcon],
        ['tournaments', 'Tournaments', TrophyIcon],
        ['account', 'Account', UserIcon],
      ] as const).map(([tab, label, Icon]) => (
        <button key={tab} data-open-online={tab} type="button" disabled={!connected || opening} onClick={() => void open(tab)}>
          <Icon size={19} />{label}
        </button>
      ))}
    </nav>
    {(!connected || failed) && <p role="status" className="mobile-connect-note">
      {!connected ? 'You’re offline. All 12 games are ready for practice.' : 'Couldn’t open online play. Check your connection and try again.'}
    </p>}
  </>
}

export default function MobilePlayer({ active, backSignal, exitApp, openOnline }: {
  openOnline: OpenOnline
  active: boolean
  backSignal: number
  exitApp: () => void
}) {
  const [filter, setFilter] = useState<Category>('All')
  const [game, setGame] = useState<Game | null>(null)
  const [round, setRound] = useState({ seed: 0, sequence: 0 })
  const [finished, setFinished] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [sound, setSound] = useState(true)
  const lastSignal = useRef(backSignal)
  const lastGame = useRef<Game['id'] | null>(null)
  const player = useRef<HTMLDivElement>(null)
  const library = useRef<HTMLElement>(null)
  const libraryScroll = useRef(0)
  const back = useRef<HTMLButtonElement>(null)

  const closeOverlay = useCallback(() => setOverlay(null), [])
  const showLibrary = useCallback(() => {
    setOverlay(null)
    setGame(null)
  }, [])

  function startRound() {
    const seed = nextSeed()
    setFinished(false)
    setOverlay(null)
    setRound((previous) => ({ seed, sequence: previous.sequence + 1 }))
  }

  function play(selected: Game) {
    lastGame.current = selected.id
    libraryScroll.current = player.current?.scrollTop ?? 0
    setGame(selected)
    startRound()
  }

  const leave = useCallback(() => {
    if (finished) showLibrary()
    else setOverlay('leave')
  }, [finished, showLibrary])

  const handleBack = useCallback(() => {
    if (overlay) closeOverlay()
    else if (game) leave()
    else exitApp()
  }, [closeOverlay, exitApp, game, leave, overlay])

  useEffect(() => {
    if (backSignal === lastSignal.current) return
    lastSignal.current = backSignal
    handleBack()
  }, [backSignal, handleBack])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat && !overlay) {
        event.preventDefault()
        handleBack()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [handleBack, overlay])

  useLayoutEffect(() => {
    if (!active && game && !finished) setOverlay((current) => current ?? 'pause')
  }, [active, finished, game])

  useLayoutEffect(() => {
    if (player.current) player.current.scrollTop = game ? 0 : libraryScroll.current
  }, [game, round.sequence])

  useEffect(() => {
    if (game) back.current?.focus({ preventScroll: true })
    else if (lastGame.current) library.current?.querySelector<HTMLButtonElement>(`[data-game-id="${lastGame.current}"]`)?.focus({ preventScroll: true })
  }, [game])

  const finishRound = useCallback(() => setFinished(true), [])
  const actions = { onFinish: finishRound, onReplay: startRound, onLibrary: showLibrary }
  const props = { ...actions, seed: round.seed, paused: !active || overlay !== null }
  return (
    <div ref={player} className="mobile-player" data-screen={game?.id ?? 'library'}>
      <header className="mobile-top">
        <div className="mobile-top__inner">
          {game ? (
            <>
              <button type="button" ref={back} data-mobile-back className="mobile-top__back" onClick={leave} aria-label="Back to games">
                <ChevronRightIcon size={21} />
              </button>
              <strong className="mobile-top__title">{game.title}</strong>
              {!finished && <button type="button" className="mobile-top__pause" onClick={() => setOverlay('pause')}>Pause</button>}
            </>
          ) : (
            <>
              <BrandLockup size="md" />
              <span className="mobile-offline"><span aria-hidden="true" />Offline ready</span>
            </>
          )}
        </div>
      </header>

      {game ? (
        <main key={game.id} className="mobile-game">
          <GameBoundary key={round.sequence} onLibrary={showLibrary} onFinish={finishRound}>
            <Suspense fallback={<p role="status" className="mobile-loading">Loading {game.title}…</p>}>
              {game.id === 'competitive-sudoku' ? <OfflineSudoku {...props} />
                : game.id === 'stack-tower' ? <OfflineTower {...props} sound={sound} onToggleSound={() => setSound(value => !value)} />
                : game.id === 'lexiduel' ? <OfflineLexi {...props} />
                : game.id === 'spot-the-difference' ? <OfflineSpot {...props} />
                : game.category === 'Board' ? <OfflineBoards {...props} gameId={game.id} />
                : <OfflineArcade {...props} gameId={game.id} />}
            </Suspense>
          </GameBoundary>
        </main>
      ) : (
        <main ref={library} className="mobile-library" data-mobile-library>
          <OnlineMenu openOnline={openOnline} />
          <h1>Practice <span>{games.length}</span></h1>
          <div role="group" aria-label="Filter games" className="mobile-filters">
            {categories.map(name => (
              <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>
                {name}
              </button>
            ))}
          </div>
          <div className="mobile-library__cards">
            {games.filter(item => filter === 'All' || item.category === filter).map(item => (
              <button key={item.id} type="button" className="mobile-card" data-game-id={item.id}
                aria-label={`Play ${item.title}`} onClick={() => play(item)}>
                <img className="mobile-card__cover" src={`/covers/${item.id}.webp`} alt="" />
                <span className="mobile-card__body">
                  <strong>{item.title}</strong>
                  <span className="mobile-card__play"><PlayIcon size={14} /></span>
                </span>
              </button>
            ))}
          </div>
        </main>
      )}
      <RoundDialog overlay={overlay} close={closeOverlay} confirm={showLibrary} />
    </div>
  )
}
