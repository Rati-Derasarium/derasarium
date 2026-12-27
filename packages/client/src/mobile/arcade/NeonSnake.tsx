import { SnakeAudio, SnakeRenderer } from '@derasarium/games/neon-snake'
import { NeonSnakeEngine } from '@derasarium/games/neon-snake/engine'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  directionKeys, formatClock, useArcadeKeys, useSound, useSwipe, useTicks, type ArcadeRunProps, type Direction,
} from './runtime'
import { ArcadeResult, DirectionPad, SoundButton, Stats } from './common'

const COUNTDOWN_TICKS = 126
const ending = {
  wall: 'You hit a wall.',
  body: 'You hit your own tail.',
  time: 'Time is up.',
  no_space: 'You filled the arena.',
}

function snapshot(engine: NeonSnakeEngine) {
  return {
    score: engine.score,
    length: engine.snake.length,
    orbs: engine.orbsEaten,
    bonus: engine.bonusEaten,
    seconds: Math.ceil(engine.ticksRemaining / 60),
    cause: engine.endCause,
  }
}

export default function NeonSnake(props: ArcadeRunProps) {
  const { paused, seed } = props
  const [engine] = useState(() => new NeonSnakeEngine(seed))
  const [state, setState] = useState(() => snapshot(engine))
  const [started, setStarted] = useState(false)
  const [count, setCount] = useState(3)
  const countdown = useRef(COUNTDOWN_TICKS)
  const previousCount = useRef(3)
  const seconds = useRef(state.seconds)
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<SnakeRenderer | null>(null)
  const running = !paused && started && !state.cause
  const canTurn = running && count === 0
  const sound = useSound(paused || Boolean(state.cause), () => {
    const audio = new SnakeAudio()
    audio.set(false, true, false)
    return audio
  }, audio => audio.destroy())

  const paint = useCallback((alpha = 0) => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (context && element) renderer.current?.draw(context, engine, element.width, element.height, { boardOnly: true, alpha })
  }, [engine])

  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return
    renderer.current = new SnakeRenderer()
    function resize() {
      if (!element) return
      const width = Math.min(1600, Math.round(element.clientWidth * Math.min(2, window.devicePixelRatio || 1)))
      if (!width) return
      element.width = width
      element.height = Math.round(width * 9 / 16)
      paint()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    return () => {
      observer.disconnect()
      renderer.current = null
    }
  }, [paint, state.cause])

  useTicks(running, () => {
    if (countdown.current > 0) {
      countdown.current--
      const next = Math.ceil(countdown.current / 42)
      if (next !== previousCount.current) {
        previousCount.current = next
        setCount(next)
        sound.audio.current?.play('count')
      }
      return
    }
    if (engine.gameOver) return
    const score = engine.score
    const bonus = engine.bonusEaten
    engine.update(1 / 60, {})
    const next = Math.ceil(engine.ticksRemaining / 60)
    if (engine.score !== score) sound.audio.current?.play(engine.bonusEaten !== bonus ? 'gold' : 'apple')
    if (engine.gameOver || next !== seconds.current || engine.score !== score) {
      seconds.current = next
      setState(snapshot(engine))
    }
  }, paint)

  function turn(direction: Direction) {
    if (!canTurn || !engine.queueTurn(direction)) return
    const audio = sound.unlock()
    audio?.unlock()
    audio?.play('turn')
  }

  const swipe = useSwipe(canTurn, turn)
  useArcadeKeys(canTurn, (key, repeat) => {
    const direction = directionKeys[key]
    if (!direction) return false
    if (!repeat) turn(direction)
    return true
  })

  if (state.cause) {
    return (
      <ArcadeResult title="Run complete" stats={ [['Score', state.score], ['Length', state.length], ['Gold orbs', state.bonus]] } {...props}>
        <p>{ending[state.cause]}</p>
      </ArcadeResult>
    )
  }

  return (
    <div className="arcade-work arcade-work--snake">
      <Stats stats={ [['Score', state.score], ['Length', state.length], ['Time', formatClock(state.seconds), state.seconds <= 10]] } />
      <div className="arcade-stage arcade-snake-stage" {...swipe}>
        <canvas ref={canvas} width="1024" height="576" aria-label="Temple arena" />
        {!started && (
          <div className="arcade-stage-overlay">
            <button className="mobile-btn mobile-btn--primary" type="button" disabled={paused} onClick={() => {
              if (paused || started) return
              sound.unlock()?.unlock()
              setStarted(true)
            }}>Start run</button>
          </div>
        )}
        {started && count > 0 && (
          <div className="arcade-stage-overlay arcade-countdown" role="status" aria-label={`Starting in ${count}`}>{count}</div>
        )}
      </div>
      <div className="arcade-controls">
        <p className="arcade-hint">Swipe or tap an arrow to turn. Collect orbs and avoid the walls.</p>
        <DirectionPad action="Turn" disabled={!canTurn} move={turn} cross />
        <SoundButton {...sound} disabled={paused} />
      </div>
    </div>
  )
}
