import { BLITZ_CLOCK_SEC } from '@derasarium/games/checkers/constants'
import { getLegalCheckersMoves, isKingPiece, newCheckersPosition, ownerOfPiece, stepCheckers } from '@derasarium/games/checkers/engine'
import { mulberry32 } from '@derasarium/shared'
import { useState } from 'react'
import { checkersTurns } from '../../game-loader/checkersSearch'
import { BoardFrame, SquareBoard } from './BoardFrame'
import { squareName } from './squares'
import { useRound, type RoundActions } from './round'

const endDetails = {
  capture: 'All opposing pieces were captured.',
  blocked: 'There are no legal moves left for the side to play.',
  repetition: 'The position repeated three times.',
  'no progress': 'The move limit was reached without a capture or a man advancing.',
}

function rateBoard(board: number[]) {
  return board.reduce((score, piece, index) => {
    if (!piece) return score
    const side = ownerOfPiece(piece)
    const row = Math.floor(index / 8)
    const column = index % 8
    const advancement = side === 2 ? row : 7 - row
    const value = (isKingPiece(piece) ? 176 : 100 + advancement * 3) + 5 - Math.abs(column - 3.5)
    return score + (side === 2 ? value : -value)
  }, 0)
}

function chooseTurn(board: number[], random: () => number) {
  let best: number[] = []
  let value = -Infinity
  for (const turn of checkersTurns(board, 2, null)) {
    const replies = checkersTurns(turn.board, 1, null)
    const score = (replies.length ? Math.min(...replies.map(reply => rateBoard(reply.board))) : 10_000) + random() * 9
    if (score <= value) continue
    value = score
    best = turn.path
  }
  return best
}

export default function CheckersBoard(actions: RoundActions) {
  const [position] = useState(newCheckersPosition)
  const [random] = useState(() => mulberry32(actions.seed))
  const [selected, setSelected] = useState<number | null>(null)

  function move(from: number, to: number) {
    const applied = stepCheckers(position, from, to)
    if (!applied.ok) return null
    setSelected(position.chain)
    return {
      next: position.active,
      outcome: applied.ended && { winner: applied.ended.winner, detail: endDetails[applied.ended.reason] },
    }
  }

  const round = useRound(actions, BLITZ_CLOCK_SEC, 1, play => {
    const path = chooseTurn(position.board, random)
    play(2, () => {
      let applied = null
      for (let hop = 1; hop < path.length; hop++) applied = move(path[hop - 1], path[hop])
      return applied
    })
  })

  const moves = round.side === 1 ? getLegalCheckersMoves(position.board, position.active, position.chain) : []
  const last = position.paths.at(-1)
  const locked = actions.paused || round.side !== 1

  function select(index: number) {
    const target = moves.find(move => move.from === selected && move.to === index)
    if (target) round.play(1, () => move(target.from, target.to))
    else if (position.chain === null) {
      setSelected(index !== selected && moves.some(move => move.from === index) ? index : null)
    }
  }

  const squares = position.board.map((piece, index) => {
    const owner = ownerOfPiece(piece)
    const king = isKingPiece(piece)
    const target = moves.some(move => move.from === selected && move.to === index)
    return {
      label: squareName(index) + (piece ? ', ' + (owner === 1 ? 'red' : 'black') + (king ? ' king' : ' checker') : ', empty')
        + (target ? ', legal destination' : ''),
      selected: index === selected,
      target,
      last: index === last?.[0] || index === last?.at(-1),
      piece: piece ? <span aria-hidden="true" className="offline-board__disc" data-side={owner}>{king ? 'K' : ''}</span> : null,
    }
  })
  const status = round.side === 2 ? 'Computer’s turn' : position.chain !== null ? 'Continue the jump'
    : moves[0]?.capturedIdx != null ? 'Your turn · Capture required' : 'Your turn'

  return (
    <BoardFrame gameId="checkers" {...actions} round={round} sideNames={{ 1: 'Red', 2: 'Black' }}
      status={status} control="3 min + 1 s per turn">
      <SquareBoard label="Checkers board" startSquare={40} squares={squares} locked={locked} select={select} />
    </BoardFrame>
  )
}
