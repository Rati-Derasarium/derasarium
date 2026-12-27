import { BLITZ_CLOCK_SEC, COLS, ROWS } from '@derasarium/games/connect-4/constants'
import { findDropRow, findWinningCells, isBoardFull } from '@derasarium/games/connect-4/engine'
import { useState } from 'react'
import { quickConnectColumn } from '../../game-loader/connectSearch'
import { BoardFrame } from './BoardFrame'
import { otherSide, useRound, type Outcome, type RoundActions, type Side } from './round'

const sideNames = { 1: 'Red', 2: 'Gold' } as const
const columns = Array.from({ length: COLS }, (_, col) => col)
const rows = Array.from({ length: ROWS }, (_, row) => row)

export default function ConnectBoard(actions: RoundActions) {
  const [board, setBoard] = useState<number[]>(() => Array(COLS * ROWS).fill(0))
  const [last, setLast] = useState<number>()

  function drop(col: number, side: Side) {
    const row = findDropRow(board, col)
    if (row < 0) return null
    const index = row * COLS + col
    const nextBoard = board.slice()
    nextBoard[index] = side
    setBoard(nextBoard)
    setLast(index)
    let outcome: Outcome | undefined
    if (findWinningCells(nextBoard, side)) outcome = { winner: side, detail: 'Four in a row.' }
    else if (isBoardFull(nextBoard)) outcome = { winner: null, detail: 'The board is full.' }
    return { next: otherSide(side), outcome }
  }

  const round = useRound(actions, BLITZ_CLOCK_SEC, 0, play => {
    const col = quickConnectColumn(board, 2)
    if (col >= 0) play(2, () => drop(col, 2))
  })

  const turn = round.side === 1 ? 'Your turn' : 'Computer’s turn'
  const status = last === undefined ? turn : turn + ' · ' + sideNames[board[last] as Side] + ' played column ' + (last % COLS + 1)

  return (
    <BoardFrame gameId="connect-4" {...actions} round={round} sideNames={sideNames}
      status={status} control="1 min per side">
      <div className="offline-board__frame offline-board__frame--connect">
        <div className="offline-board__columns" role="group" aria-label="Connect 4 board">
          {columns.map(col => {
            const colors = rows.map(row => board[row * COLS + col]).filter(Boolean).reverse().map(side => sideNames[side as Side])
            const full = colors.length === ROWS
            const locked = actions.paused || full || round.side !== 1
            return (
              <button type="button" key={col} className="offline-board__column"
                aria-label={'Drop in column ' + (col + 1)}
                aria-description={colors.length ? 'From bottom: ' + colors.join(', ') + (full ? '. Column full.' : '.') : 'Empty column.'}
                aria-disabled={locked}
                onClick={() => { if (!locked) round.play(1, () => drop(col, 1)) }}>
                <span aria-hidden="true" className="offline-board__column-number">{col + 1}</span>
                {rows.map(row => {
                  const index = row * COLS + col
                  return (
                    <span key={row} aria-hidden="true" className="offline-board__slot" data-last={last === index}>
                      {board[index] > 0 && <span className="offline-board__disc" data-side={board[index]} />}
                    </span>
                  )
                })}
              </button>
            )
          })}
        </div>
      </div>
    </BoardFrame>
  )
}
