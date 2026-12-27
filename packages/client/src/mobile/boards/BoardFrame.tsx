import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import RoundResult from '../RoundResult'
import type { Round, RoundActions, Side } from './round'
import { files, squareName } from './squares'

export type BoardGame = 'blitz-chess' | 'checkers' | 'connect-4'

type FrameProps = Pick<RoundActions, 'onReplay' | 'onLibrary'> & {
  gameId: BoardGame
  sideNames: Record<Side, string>
  control: string
  status: string
  round: Round
  children: ReactNode
}

function clockText(milliseconds: number) {
  const seconds = Math.ceil(milliseconds / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function BoardFrame({ gameId, sideNames, control, status, round, onReplay, onLibrary, children }: FrameProps) {
  return (
    <div className="offline-board" data-board-game={gameId}>
      {round.outcome ? (
        <RoundResult
          title={round.outcome.winner === null ? 'Draw' : round.outcome.winner === 1 ? 'You win' : 'Computer wins'}
          onReplay={onReplay}
          onLibrary={onLibrary}
          showTrophy={round.outcome.winner === 1}
        >
          <p>{round.outcome.detail}</p>
        </RoundResult>
      ) : (
        <>
          <div className="offline-board__clocks">
            {([1, 2] as const).map(side => (
              <div key={side} className="offline-board__player" data-active={round.side === side}>
                <div className="offline-board__player-name">
                  <strong>{side === 1 ? 'You' : 'Computer'}</strong>
                  <span>{sideNames[side]}</span>
                </div>
                <span role="timer" aria-label={sideNames[side] + ' time remaining'}
                  className="offline-board__clock" data-urgent={round.banks[side] < 10_000}>
                  {clockText(round.banks[side])}
                </span>
              </div>
            ))}
          </div>
          {children}
          <div className="offline-board__details">
            <p role="status">{status}</p>
            <span>{control}</span>
          </div>
        </>
      )}
    </div>
  )
}

type Square = {
  label: string
  selected?: boolean
  target?: boolean
  last?: boolean
  checked?: boolean
  piece: ReactNode
}

export function SquareBoard({ label, squares, locked, startSquare = 52, select }: {
  label: string
  squares: Square[]
  locked: boolean
  startSquare?: number
  select: (index: number) => void
}) {
  const [focused, setFocused] = useState(startSquare)
  const elements = useRef<Array<HTMLButtonElement | null>>([])

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const col = index % 8
    const row = Math.floor(index / 8)
    const destination = {
      ArrowLeft: col > 0 ? index - 1 : index,
      ArrowRight: col < 7 ? index + 1 : index,
      ArrowUp: row > 0 ? index - 8 : index,
      ArrowDown: row < 7 ? index + 8 : index,
    }[event.key]
    if (destination === undefined) return
    event.preventDefault()
    elements.current[destination]?.focus({ preventScroll: true })
  }

  return (
    <div className="offline-board__frame">
      <div className="offline-board__grid" role="group" aria-label={label}>
        {squares.map((square, index) => (
          <button
            type="button"
            key={index}
            ref={element => { elements.current[index] = element }}
            aria-label={square.label}
            aria-pressed={square.selected || undefined}
            aria-disabled={locked}
            tabIndex={index === focused ? 0 : -1}
            className="offline-board__square"
            data-square={squareName(index)}
            data-dark={(Math.floor(index / 8) + index % 8) % 2 === 1}
            data-selected={square.selected}
            data-target={square.target}
            data-last={square.last}
            data-checked={square.checked}
            onFocus={() => setFocused(index)}
            onKeyDown={event => onKeyDown(event, index)}
            onClick={() => { if (!locked) select(index) }}
          >
            {index % 8 === 0 && <span aria-hidden="true" className="offline-board__rank">{8 - Math.floor(index / 8)}</span>}
            {index >= 56 && <span aria-hidden="true" className="offline-board__file">{files[index % 8]}</span>}
            {square.piece}
          </button>
        ))}
      </div>
    </div>
  )
}
