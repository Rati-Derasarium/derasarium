import createSudoku from '@derasarium/games/competitive-sudoku'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import BrandLockup from '../components/BrandLockup'
import { ChevronRightIcon, PlayIcon } from '../components/icons'
import { SudokuBoard } from '../game-loader/SudokuBoard'
import { SudokuTime } from '../game-loader/SudokuMatch'
import OfflineTower from './OfflineTower'
import RoundResult from './RoundResult'
import './mobile-player.css'

const GAMES = [
  {
    id: 'competitive-sudoku',
    title: 'Competitive Sudoku',
    genre: 'Logic puzzle',
    description: 'Solve a 6 × 6 grid and race your own clock.',
  },
  {
    id: 'stack-tower',
    title: 'Stack Tower',
    genre: 'Timing game',
    description: 'Time each drop and build as high as you can.',
  },
] as const

type Game = typeof GAMES[number]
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

export default function MobilePlayer({ active, backSignal, exitApp }: {
  active: boolean
  backSignal: number
  exitApp: () => void
}) {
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
  const paused = !active || overlay !== null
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
              <span className="mobile-offline"><span aria-hidden="true" />Offline play</span>
            </>
          )}
        </div>
      </header>

      {game ? (
        <main key={game.id} className="mobile-game">
          {game.id === 'competitive-sudoku' ? (
            <OfflineSudoku key={round.sequence} seed={round.seed} paused={paused} {...actions} />
          ) : (
            <OfflineTower key={round.sequence} seed={round.seed} paused={paused} sound={sound}
              onToggleSound={() => setSound((enabled) => !enabled)} {...actions} />
          )}
        </main>
      ) : (
        <main ref={library} className="mobile-library" data-mobile-library>
          <h1>Games</h1>
          <div className="mobile-library__cards">
            {GAMES.map((item) => (
              <article className="mobile-card" key={item.id}>
                <img className="mobile-card__cover" src={`/covers/${item.id}.webp`} alt="" />
                <div className="mobile-card__body">
                  <p className="mobile-card__genre">{item.genre}</p>
                  <h2>{item.title}</h2>
                  <p className="mobile-card__description">{item.description}</p>
                  <button
                    type="button"
                    className="mobile-btn mobile-btn--primary mobile-card__play"
                    data-game-id={item.id}
                    aria-label={`Play ${item.title}`}
                    onClick={() => play(item)}
                  >
                    <PlayIcon size={15} /> Play <ChevronRightIcon size={15} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </main>
      )}
      <RoundDialog overlay={overlay} close={closeOverlay} confirm={showLibrary} />
    </div>
  )
}
