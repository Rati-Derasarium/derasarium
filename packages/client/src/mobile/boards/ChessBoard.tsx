import { BLITZ_CLOCK_SEC } from '@derasarium/games/blitz-chess/constants'
import { mulberry32 } from '@derasarium/shared'
import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js'
import { useMemo, useState } from 'react'
import { ChessPiece } from '../../game-loader/ChessPieces'
import { BoardFrame, SquareBoard } from './BoardFrame'
import { squareName } from './squares'
import { otherSide, useRound, type Outcome, type RoundActions, type Side } from './round'

const names: Record<PieceSymbol, string> = {
  p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king',
}
const pieceValues: Record<PieceSymbol, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }
const promotions = ['q', 'r', 'b', 'n'] as const

function moveScore(move: Move, random: () => number) {
  if (move.san.endsWith('#')) return 100_000
  const file = move.to.charCodeAt(0) - 97
  const rank = Number(move.to[1]) - 1
  const centrality = 7 - Math.abs(file - 3.5) - Math.abs(rank - 3.5)
  const next = new Chess(move.after)
  const attacked = next.isAttacked(move.to, 'w')
  const capture = move.captured ? pieceValues[move.captured] : 0
  const promotion = move.promotion ? pieceValues[move.promotion] - pieceValues.p : 0
  return capture + promotion + centrality * (move.piece === 'k' ? -2 : 6)
    + (move.san.endsWith('+') ? 18 : 0)
    - (attacked ? pieceValues[move.promotion ?? move.piece] * 0.85 : 0)
    + random() * 14
}

function result(game: Chess, mover: Side): Outcome | undefined {
  if (game.isCheckmate()) return { winner: mover, detail: 'Checkmate.' }
  if (game.isStalemate()) return { winner: null, detail: 'Stalemate.' }
  if (game.isInsufficientMaterial()) return { winner: null, detail: 'Insufficient material.' }
  if (game.isThreefoldRepetition()) return { winner: null, detail: 'Threefold repetition.' }
  if (game.isDrawByFiftyMoves()) return { winner: null, detail: 'Fifty-move rule.' }
}

export default function ChessBoard(actions: RoundActions) {
  const [game] = useState(() => new Chess())
  const [random] = useState(() => mulberry32(actions.seed))
  const [lastMove, setLastMove] = useState<Move>()
  const [selected, setSelected] = useState<Square>()
  const [promotion, setPromotion] = useState<Move[]>()

  function apply(move: Move, mover: Side) {
    const played = game.move(move)
    setLastMove(played)
    setSelected(undefined)
    setPromotion(undefined)
    return { next: otherSide(mover), outcome: result(game, mover) }
  }

  const round = useRound(actions, BLITZ_CLOCK_SEC, 0, play => {
    let best: Move | undefined
    let value = -Infinity
    for (const move of game.moves({ verbose: true })) {
      const score = moveScore(move, random)
      if (score <= value) continue
      best = move
      value = score
    }
    if (best) {
      const chosen = best
      play(2, () => apply(chosen, 2))
    }
  })
  const targets = useMemo(() => selected ? game.moves({ square: selected, verbose: true }) : [], [game, selected])
  const inCheck = game.isCheck()
  const locked = actions.paused || round.side !== 1

  function select(index: number) {
    const square = squareName(index) as Square
    const moves = targets.filter(move => move.to === square)
    if (moves[0]?.promotion) {
      setPromotion(moves)
      return
    }
    if (moves[0]) round.play(1, () => apply(moves[0], 1))
    else setSelected(game.get(square)?.color === 'w' && selected !== square ? square : undefined)
  }

  const squares = game.board().flat().map((piece, index) => {
    const square = squareName(index)
    const target = targets.some(move => move.to === square)
    return {
      label: square + (piece ? ', ' + (piece.color === 'w' ? 'white ' : 'black ') + names[piece.type] : ', empty')
        + (target ? ', legal destination' : ''),
      selected: square === selected,
      target,
      last: square === lastMove?.from || square === lastMove?.to,
      checked: inCheck && piece?.type === 'k' && piece.color === game.turn(),
      piece: piece && <ChessPiece color={piece.color} type={piece.type} style="classic" />,
    }
  })

  const turn = round.side === 1 ? 'Your turn' : 'Computer’s turn'
  const status = promotion ? 'Choose a piece to promote your pawn.' : inCheck ? turn + ' · Check' : turn
  return (
    <BoardFrame gameId="blitz-chess" {...actions} round={round} sideNames={{ 1: 'White', 2: 'Black' }}
      status={status} control="3 min per side">
      <SquareBoard label="Chessboard" squares={squares} locked={locked || Boolean(promotion)} select={select} />
      {promotion && (
        <div className="offline-board__promotion" role="group" aria-label="Choose promotion">
          {promotions.map(type => {
            const move = promotion.find(candidate => candidate.promotion === type)
            return move && (
              <button key={type} type="button" className="mobile-btn" disabled={locked}
                onClick={() => round.play(1, () => apply(move, 1))}>
                <ChessPiece color="w" type={type} style="classic" />{names[type]}
              </button>
            )
          })}
          <button type="button" className="mobile-btn" onClick={() => setPromotion(undefined)} disabled={locked}>Cancel</button>
        </div>
      )}
    </BoardFrame>
  )
}
