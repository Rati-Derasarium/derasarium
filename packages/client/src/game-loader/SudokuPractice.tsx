import { useEffect, useRef, useState } from 'react'
import createSudoku from '@derasarium/games/competitive-sudoku'
import { SUDOKU_PENALTY_MS } from '@derasarium/shared'
import { PracticeChoice, PracticeFold, PracticeInvite, PracticeLobby } from './PracticeLobby'
import { SudokuBoard } from './SudokuBoard'
import { SudokuTime } from './SudokuMatch'
import { usePracticeActivity } from './usePracticeActivity'

type Props = { exit: () => void; invite?: () => void }
const nextSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

export default function SudokuPractice({ exit, invite }: Props) {
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') exit()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [exit])

  if (playing) return <SudokuRound exit={exit} invite={invite} menu={() => setPlaying(false)} />

  return (
    <div className="ac-game-shell" data-practice="competitive-sudoku">
      <header className="ac-game-shell__header">
        <strong>Competitive Sudoku · Practice</strong>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={exit}>
          Exit
        </button>
      </header>
      <div className="ac-game-shell__stage">
        <PracticeLobby
          gameId="competitive-sudoku"
          title="Competitive Sudoku"
          description="Place 1 to 6 once in each row, column and 2 × 3 box."
          footer={<PracticeInvite onClick={invite} />}
        >
          <PracticeChoice
            primary
            icon="grid"
            title="New puzzle"
            hint="Solve a fresh 6 × 6 grid at your own pace."
            meta="No time limit"
            onClick={() => setPlaying(true)}
          />
          <PracticeFold
            icon="puzzle"
            title="Reading the grid"
            hint="Find a missing digit and check your time."
          >
            <p>
              Start with a row or box that has one empty square. If it contains 1, 2, 4, 5 and 6, the missing
              number is 3.
            </p>
            <p>
              Tap an empty square, then a digit. You can also use the arrow and number keys. Each mistake adds{' '}
              {SUDOKU_PENALTY_MS / 1000} seconds to your final time.
            </p>
          </PracticeFold>
          <PracticeFold icon="book" title="Pencil notes" hint="Mark possible digits before committing.">
            <p>
              Turn on Pencil or press P, then enter each candidate. Tap a digit again to remove it. Clear
              notes erases the marks in the selected square.
            </p>
            <p>Turn Pencil off to place a number. Matching notes disappear from its row, column and box.</p>
          </PracticeFold>
        </PracticeLobby>
      </div>
    </div>
  )
}

function SudokuRound({ exit, invite, menu }: Props & { menu: () => void }) {
  const [seed, setSeed] = useState(nextSeed)
  const [model] = useState(createSudoku)
  const [grid, setGrid] = useState(() => model.snapshot())
  const container = useRef<HTMLElement>(null)
  const { start, end } = usePracticeActivity('competitive-sudoku')

  useEffect(() => {
    model.init(container.current!, 'practice', null, seed)
    model.start()
    start()
    const refresh = () => setGrid(model.snapshot())
    refresh()
    const timer = window.setInterval(refresh, 100)
    const finish = () => {
      window.clearInterval(timer)
      end(true)
    }
    model.addEventListener('gameOver', finish)
    return () => {
      window.clearInterval(timer)
      model.removeEventListener('gameOver', finish)
      model.destroy()
    }
  }, [model, seed, start, end])

  function newPuzzle() {
    end(false)
    setGrid(null)
    setSeed(nextSeed())
  }

  return (
    <main ref={container} style={{ height: '100dvh', overflow: 'auto' }}>
      {grid && (grid.solvedMs !== null ? (
        <section className="ac-fullscreen-center" style={{ flexDirection: 'column', gap: 'var(--space-4)', textAlign: 'center' }}>
          <h1>Grid solved</h1>
          <SudokuTime {...grid} />
          <button type="button" className="ac-btn ac-btn--primary" onClick={newPuzzle}>New puzzle</button>
          <button type="button" className="ac-btn ac-btn--secondary" onClick={menu}>Practice menu</button>
          {invite && <button type="button" className="ac-btn ac-btn--secondary" onClick={invite}>Challenge a friend</button>}
          <button type="button" className="ac-btn ac-btn--ghost" onClick={exit}>Exit practice</button>
        </section>
      ) : (
        <SudokuBoard key={seed} {...grid} locked={false} durationMs={null}
          onExit={exit} onNewPuzzle={newPuzzle} onInvite={invite}
          onEntry={(cell, digit) => {
            model.enter(cell, digit)
            setGrid(model.snapshot())
          }}
        />
      ))}
    </main>
  )
}
