import { RpsBoard } from '../../game-loader/RpsBoard'
import type { ArcadeRunProps } from './runtime'

export default function RockPaperScissors(props: ArcadeRunProps) {
  return <RpsBoard {...props} />
}
