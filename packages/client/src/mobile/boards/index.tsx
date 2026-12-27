import type { BoardGame } from './BoardFrame'
import CheckersBoard from './CheckersBoard'
import ChessBoard from './ChessBoard'
import ConnectBoard from './ConnectBoard'
import type { RoundActions } from './round'
import './boards.css'

export default function OfflineBoards({ gameId, ...actions }: RoundActions & { gameId: BoardGame }) {
  if (gameId === 'blitz-chess') return <ChessBoard {...actions} />
  if (gameId === 'checkers') return <CheckersBoard {...actions} />
  return <ConnectBoard {...actions} />
}
