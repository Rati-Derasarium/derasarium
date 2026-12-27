import { BlitzRun } from '@derasarium/games/2048-blitz/rules'
import { TileBoard } from '@derasarium/games/2048-blitz/tiles'
import { useLayoutEffect, useRef, useState } from 'react'
import { BlitzAudio } from '../../../../../games/2048-blitz/audio'
import { BLITZ_DURATION_SEC } from '../../../../../games/2048-blitz/constants'
import {
  directionKeys, formatClock, useArcadeKeys, useFrame, useSound, useSwipe, type ArcadeRunProps, type Direction,
} from './runtime'
import { ArcadeResult, DirectionPad, SoundButton, Stats } from './common'

export default function Blitz2048(props: ArcadeRunProps) {
  const { seed, paused } = props
  const [run] = useState(() => new BlitzRun(seed))
  const [state, setState] = useState(() => run.snapshot())
  const [seconds, setSeconds] = useState(BLITZ_DURATION_SEC)
  const clock = useRef(0)
  const previousSecond = useRef(BLITZ_DURATION_SEC)
  const boardHost = useRef<HTMLDivElement>(null)
  const board = useRef<TileBoard | null>(null)
  const running = !paused && !state.over
  const sound = useSound(!running, () => new BlitzAudio(() => !run.over), audio => audio.dispose())

  useLayoutEffect(() => {
    if (state.over || !boardHost.current) return
    const tiles = new TileBoard(boardHost.current)
    board.current = tiles
    return () => {
      tiles.element.getAnimations?.({ subtree: true }).forEach(animation => animation.cancel())
      tiles.dispose()
      board.current = null
    }
  }, [state.over])

  useLayoutEffect(() => {
    board.current?.draw(state, false)
  }, [state])

  useLayoutEffect(() => {
    board.current?.element.getAnimations?.({ subtree: true }).forEach(animation => {
      if (paused && animation.playState === 'running') animation.pause()
      else if (!paused && animation.playState === 'paused') animation.play()
    })
  }, [paused])

  useFrame(running, (dt) => {
    if (run.over) return
    clock.current += dt * 1000
    run.advance(clock.current)
    const next = Math.max(0, BLITZ_DURATION_SEC - Math.floor(clock.current / 1000))
    if (next !== previousSecond.current) {
      previousSecond.current = next
      setSeconds(next)
      sound.audio.current?.tick(next, true)
    }
    if (run.over) setState(run.snapshot())
  })

  function move(direction: Direction) {
    if (!running || run.over) return
    const audio = sound.unlock()
    audio?.unlock()
    const moved = run.move(direction, clock.current)
    const next = run.snapshot()
    if (!moved && !next.over) board.current?.nudge(direction)
    audio?.move(next.points, next.streak, next.slides.filter(slide => slide.merged).length / 2, !moved)
    setState(next)
  }

  const swipe = useSwipe(running, move)
  useArcadeKeys(running, (key) => {
    const direction = directionKeys[key]
    if (!direction) return false
    move(direction)
    return true
  })

  if (state.over) {
    return (
      <ArcadeResult title="Blitz complete" stats={ [['Score', state.score], ['Best tile', state.bestTile], ['Moves', state.moves]] } {...props}>
        <p>{state.cause === 'time' ? 'Time is up.' : 'The board is out of moves.'}</p>
      </ArcadeResult>
    )
  }

  return (
    <div className="arcade-work arcade-work--blitz">
      <Stats stats={ [['Score', state.score], ['Best tile', state.bestTile], ['Time', formatClock(seconds), seconds <= 10]] } />
      <div className="arcade-blitz-board" ref={boardHost} {...swipe} />
      <div className="arcade-controls">
        <p className="arcade-hint">Swipe to slide tiles. Match two equal numbers to merge them.</p>
        <DirectionPad action="Move" disabled={!running} move={move} />
        <SoundButton {...sound} disabled={paused} />
      </div>
    </div>
  )
}
