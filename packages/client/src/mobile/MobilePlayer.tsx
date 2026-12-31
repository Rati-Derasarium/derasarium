import createSudoku from '@derasarium/games/competitive-sudoku'
import { Component, lazy, Suspense, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import BrandLockup from '../components/BrandLockup'
import { ChevronRightIcon, TrophyIcon, UserIcon, UsersIcon } from '../components/icons'
import { Joker } from '../game-loader/joker/route'
import { SudokuBoard } from '../game-loader/SudokuBoard'
import { SudokuTime } from '../game-loader/SudokuMatch'
import OfflineTower from './OfflineTower'
import RoundResult from './RoundResult'
import './mobile-player.css'
import './game-layouts.css'
import type { Game } from './practiceCatalog'
import { LibraryTools, PracticeGames, type OfflineState, type PracticeFilter } from './PracticeLibrary'
import { instructions } from './instructions'
import { PracticeSound, usePracticePreferences, type PracticePreferences } from './preferences'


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

type Overlay = 'pause' | 'leave' | 'settings' | 'reset' | null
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

function PlayerDialog({ overlay, game, settings, trigger, askReset, close, confirm }: {
  overlay: Overlay
  game: Game | null
  settings: PracticePreferences
  trigger: RefObject<HTMLElement | null>
  askReset: () => void
  close: () => void
  confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const safeAction = useRef<HTMLButtonElement>(null)
  const resetTrigger = useRef<HTMLButtonElement>(null)
  const previousOverlay = useRef<Overlay>(null)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (overlay) {
      if (!element.open) {
        trigger.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null
        element.showModal()
      }
      const target = overlay === 'settings' && previousOverlay.current === 'reset'
        ? resetTrigger.current : safeAction.current
      target?.focus()
    } else if (element.open) {
      element.close()
      if (trigger.current?.isConnected) trigger.current.focus()
      trigger.current = null
    }
    previousOverlay.current = overlay
  }, [overlay, trigger])

  const leaving = overlay === 'leave'
  const reset = overlay === 'reset'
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
      {overlay === 'settings' ? <>
        <h2 id="mobile-dialog-title">Practice settings</h2>
        <p id="mobile-dialog-detail">Favorites and game sounds are shared by everyone using this app on this device.</p>
        <button type="button" role="switch" aria-checked={settings.sound} aria-label="Game sounds"
          className="practice-sound" ref={safeAction} onClick={settings.toggleSound}>
          Game sounds <span aria-hidden="true">{settings.sound ? 'On' : 'Off'}</span>
        </button>
        {settings.temporary && <p role="status">Storage unavailable. Changes apply only until you close the app.</p>}
        <button type="button" className="practice-reset" ref={resetTrigger} onClick={askReset}>Reset practice settings</button>
        <button className="mobile-btn mobile-btn--primary practice-done" type="button" onClick={close}>Done</button>
      </> : reset ? <>
        <h2 id="mobile-dialog-title">Reset practice settings?</h2>
        <p id="mobile-dialog-detail">Remove your favorites here and turn sounds on. Your account, matches and coins stay the same.</p>
        <div className="mobile-dialog__actions">
          <button type="button" className="mobile-btn" ref={safeAction} onClick={close}>Cancel</button>
          <button type="button" className="mobile-btn mobile-btn--primary" onClick={confirm}>Reset settings</button>
        </div>
      </> : game && <>
        <h2 id="mobile-dialog-title">{leaving ? 'Leave this game?' : 'Game paused'}</h2>
        {leaving ? <p id="mobile-dialog-detail">Your current run will end.</p>
          : <>
            <h3>How to play {game.title}</h3>
            <p id="mobile-dialog-detail">{instructions[game.id]}</p>
          </>}
        <div className="mobile-dialog__actions">
          <button type="button" ref={safeAction} className="mobile-btn mobile-btn--primary" onClick={close}>
            {leaving ? 'Keep playing' : 'Resume'}
          </button>
          {leaving && <button type="button" className="mobile-btn" onClick={confirm}>Leave game</button>}
        </div>
      </>}
    </dialog>
  )
}

export type OnlineTab = 'play' | 'tournaments' | 'account'
type OpenOnline = (tab: OnlineTab) => Promise<void>

function OnlineMenu({ openOnline, offlineState, retryOffline }: {
  openOnline: OpenOnline; offlineState: OfflineState; retryOffline?: () => void
}) {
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
    {offlineState === 'failed' && <div className="practice-install" role="status">
      <span>Games couldn’t finish downloading. Stay online and try again.</span>
      <button data-retry-offline className="mobile-btn" type="button" onClick={retryOffline} disabled={!connected}>Retry</button>
    </div>}
    {offlineState === 'unsupported' && <p className="mobile-connect-note">This browser can’t save games for offline play.</p>}
    {(!connected || failed) && <p role="status" className="mobile-connect-note">
      {connected ? 'Couldn’t open online play. Check your connection and try again.'
        : offlineState === 'ready' ? 'You’re offline. All 16 games are ready for practice.'
          : 'You’re offline. Reconnect to load games.'}
    </p>}
  </>
}

export default function MobilePlayer({ active, backSignal, exitApp, openOnline, offlineState = 'ready', retryOffline }: {
  offlineState?: OfflineState
  retryOffline?: () => void
  openOnline: OpenOnline
  active: boolean
  backSignal: number
  exitApp: () => void
}) {
  const [filter, setFilter] = useState<PracticeFilter>('All')
  const [game, setGame] = useState<Game | null>(null)
  const [round, setRound] = useState({ seed: 0, sequence: 0 })
  const [finished, setFinished] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const settings = usePracticePreferences()
  const lastSignal = useRef(backSignal)
  const lastGame = useRef<Game['id'] | null>(null)
  const player = useRef<HTMLDivElement>(null)
  const library = useRef<HTMLElement>(null)
  const libraryScroll = useRef(0)
  const back = useRef<HTMLButtonElement>(null)
  const dialogTrigger = useRef<HTMLElement>(null)

  const openDialog = useCallback((type: 'pause' | 'leave' | 'settings', trigger?: HTMLButtonElement) => {
    dialogTrigger.current = trigger ?? null
    setOverlay(type)
  }, [])

  const closeOverlay = useCallback(() => setOverlay(current => current === 'reset' ? 'settings' : null), [])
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

  const leave = useCallback((trigger?: HTMLButtonElement) => {
    if (finished) showLibrary()
    else openDialog('leave', trigger)
  }, [finished, openDialog, showLibrary])

  const handleBack = useCallback(() => {
    if (overlay) closeOverlay()
    else if (game) {
      // Hardware Back has no native dialog default action. Send the same
      // cancel event that Escape sends to the game's open sheet.
      const sheet = player.current?.querySelector<HTMLDialogElement>('.mobile-game dialog[open]')
      if (sheet) sheet.dispatchEvent(new Event('cancel', { cancelable: true }))
      else leave()
    }
    else exitApp()
  }, [closeOverlay, exitApp, game, leave, overlay])

  useEffect(() => {
    if (backSignal === lastSignal.current) return
    lastSignal.current = backSignal
    handleBack()
  }, [backSignal, handleBack])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat && !overlay && !event.defaultPrevented) {
        if (player.current?.querySelector('.mobile-game dialog[open]')) return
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

  useLayoutEffect(() => {
    if (game) back.current?.focus()
    else if (lastGame.current) library.current?.querySelector<HTMLButtonElement>(`[data-game-id="${lastGame.current}"]`)?.focus()
  }, [game, round.sequence])

  const finishRound = useCallback(() => setFinished(true), [])
  const resumeArcadeRound = useCallback(() => setFinished(false), [])
  const actions = { onFinish: finishRound, onReplay: startRound, onLibrary: showLibrary }
  const props = { ...actions, seed: round.seed, paused: !active || overlay !== null }
  return (
    <div ref={player} className="mobile-player" data-screen={game?.id ?? 'library'}>
      <header className="mobile-top">
        <div className="mobile-top__inner">
          {game ? (
            <>
              <button type="button" ref={back} data-mobile-back className="mobile-top__back" onClick={event => leave(event.currentTarget)} aria-label="Back to games">
                <ChevronRightIcon size={21} />
              </button>
              <strong className="mobile-top__title">{game.title}</strong>
              {!finished && <button type="button" className="mobile-top__pause" onClick={event => openDialog('pause', event.currentTarget)}>Pause</button>}
            </>
          ) : (
            <>
              <BrandLockup size="md" />
              <LibraryTools state={offlineState} openSettings={trigger => openDialog('settings', trigger)} />
            </>
          )}
        </div>
      </header>

      {game ? (
        <main key={game.id} className="mobile-game">
          <PracticeSound.Provider value={settings}>
            <GameBoundary key={round.sequence} onLibrary={showLibrary} onFinish={finishRound}>
              <Suspense fallback={<p role="status" className="mobile-loading">Loading {game.title}…</p>}>
                {game.id === 'georgian-joker' ? <Joker exit={showLibrary} embedded paused={props.paused} sound={settings.sound} />
                  : game.id === 'competitive-sudoku' ? <OfflineSudoku {...props} />
                  : game.id === 'stack-tower' ? <OfflineTower {...props} sound={settings.sound} onToggleSound={settings.toggleSound} />
                  : game.id === 'lexiduel' ? <OfflineLexi {...props} />
                  : game.id === 'spot-the-difference' ? <OfflineSpot {...props} />
                  : game.category === 'Board' ? <OfflineBoards {...props} gameId={game.id} />
                  : <OfflineArcade {...props} gameId={game.id} onStart={resumeArcadeRound} />}
              </Suspense>
            </GameBoundary>
          </PracticeSound.Provider>
        </main>
      ) : (
        <main ref={library} className="mobile-library" data-mobile-library>
          <OnlineMenu openOnline={openOnline} offlineState={offlineState} retryOffline={retryOffline} />
          {settings.temporary && <p className="practice-storage" role="status">Settings can’t be saved. Changes apply only in this session.</p>}
          <PracticeGames filter={filter} select={setFilter} settings={settings} play={play} />
        </main>
      )}
      <PlayerDialog overlay={overlay} trigger={dialogTrigger} askReset={() => setOverlay('reset')} game={game} settings={settings}
        close={closeOverlay} confirm={() => {
          if (overlay === 'reset') {
            settings.clear()
            setFilter('All')
            setOverlay('settings')
          } else showLibrary()
        }} />
    </div>
  )
}
