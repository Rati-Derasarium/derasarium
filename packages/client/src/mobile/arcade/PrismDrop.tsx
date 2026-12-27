import { PrismDropAudio } from '@derasarium/games/prism-drop/audio'
import { PrismDropEngine, type PrismDropInput } from '@derasarium/games/prism-drop/engine'
import { useLayoutEffect, useRef, useState } from 'react'
import { BOARD_COLS, BOARD_ROWS, PIECE_SHAPES, type PieceType } from '../../../../../games/prism-drop/constants'
import { ArcadeResult, SoundButton, Stats } from './common'
import { formatClock, useArcadeKeys, useSound, useTicks, type ArcadeRunProps } from './runtime'

const actions = {
  moveLeft: { name: 'Move left', text: '←' },
  moveRight: { name: 'Move right', text: '→' },
  rotateCw: { name: 'Rotate clockwise', text: '↻' },
  rotateCcw: { name: 'Rotate counterclockwise', text: '↺' },
  softDropTap: { name: 'Soft drop', text: '↓' },
  holdPiece: { name: 'Hold piece', text: 'Hold' },
  hardDrop: { name: 'Hard drop', text: 'Drop piece' },
} as const

type Action = keyof typeof actions
type RepeatingAction = 'moveLeft' | 'moveRight' | 'softDropTap'
const keys: Record<string, Action> = {
  ArrowLeft: 'moveLeft', ArrowRight: 'moveRight', ArrowDown: 'softDropTap', ArrowUp: 'rotateCw',
  z: 'rotateCcw', x: 'rotateCw', c: 'holdPiece', ' ': 'hardDrop',
}

const repeats = (action: Action): action is RepeatingAction =>
  action === 'moveLeft' || action === 'moveRight' || action === 'softDropTap'

const pieceNames = ['', 'I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const

function Piece({ type }: { type: PieceType | 0 }) {
  const cells = type ? PIECE_SHAPES[type][0] : []
  const firstColumn = type === 2 ? 1 : 0
  const firstRow = type === 1 ? 1 : 0
  return (
    <div className="arcade-prism-piece" role="img" aria-label={type ? `${pieceNames[type]} piece` : 'Empty'}>
      {cells.map(([x, y]) => (
        <i key={`${x}:${y}`} data-piece={type} style={{ gridColumn: x - firstColumn + 1, gridRow: y - firstRow + 1 }} />
      ))}
    </div>
  )
}

function boardCells(engine: PrismDropEngine) {
  const cells = [...engine.board]
  const piece = engine.activePiece
  if (piece) {
    for (const [x, y] of PIECE_SHAPES[piece.type][piece.rot]) {
      const row = piece.ghostY + y
      if (row >= 0 && row < BOARD_ROWS) cells[row * BOARD_COLS + piece.x + x] = -piece.type
    }
    for (const [x, y] of PIECE_SHAPES[piece.type][piece.rot]) {
      const row = piece.y + y
      if (row >= 0 && row < BOARD_ROWS) cells[row * BOARD_COLS + piece.x + x] = piece.type
    }
  }
  return cells
}

function snapshot(engine: PrismDropEngine) {
  return {
    cells: boardCells(engine),
    next: engine.nextQueue.slice(0, 3),
    hold: engine.holdPiece,
    holdLocked: engine.holdLocked,
    score: engine.score,
    lines: engine.linesCleared,
    level: engine.level,
    seconds: Math.ceil(engine.ticksRemaining / 60),
    banner: engine.bannerText,
    over: engine.gameOver,
  }
}

export default function PrismDrop(props: ArcadeRunProps) {
  const { seed, paused } = props
  const [engine] = useState(() => new PrismDropEngine(seed))
  const [state, setState] = useState(() => snapshot(engine))
  const lastView = useRef('')
  const waiting = useRef<Action[]>([])
  const held = useRef(new Map<number, { action: RepeatingAction; due: number }>())
  const running = !paused && !state.over
  const sound = useSound(!running, () => {
    const audio = new PrismDropAudio()
    audio.configure({ music: false, sfx: true, haptics: false })
    audio.start()
    return audio
  }, audio => audio.dispose())

  useLayoutEffect(() => {
    if (!running) return
    const inputs = waiting.current
    const controls = held.current
    return () => {
      inputs.length = 0
      controls.clear()
    }
  }, [running])

  function input(action: Action) {
    if (!running || engine.gameOver) return
    if (action === 'holdPiece' && engine.holdLocked) return
    sound.unlock()?.unlock()
    if (waiting.current.length < 4) waiting.current.push(action)
  }

  useTicks(running, () => {
    if (engine.gameOver) return
    const command = waiting.current.shift()
    const frame: PrismDropInput = command ? { [command]: true } : {}
    for (const control of held.current.values()) {
      if (engine.tickCount < control.due) continue
      frame[control.action] = true
      control.due = engine.tickCount + (control.action === 'softDropTap' ? 3 : 5)
    }
    engine.update(1 / 60, frame)
    sound.audio.current?.observe(engine, frame)
    const active = engine.activePiece
    const token = [
      active?.type, active?.x, active?.y, active?.rot, engine.piecesPlaced, engine.holdPiece, engine.holdLocked,
      engine.score, Math.ceil(engine.ticksRemaining / 60), engine.bannerText, engine.gameOver,
    ].join(':')
    if (token !== lastView.current) {
      lastView.current = token
      setState(snapshot(engine))
    }
  })

  useArcadeKeys(running, (key, repeat) => {
    const action = keys[key.toLowerCase()]
    if (!action) return false
    if (!repeat || repeats(action)) input(action)
    return true
  })

  if (state.over) {
    return (
      <ArcadeResult title="Run complete" stats={ [['Score', state.score], ['Lines', state.lines], ['Level', state.level]] } {...props}>
        <p>{state.seconds === 0 ? 'Time is up.' : 'The blocks reached the top.'}</p>
      </ArcadeResult>
    )
  }

  return (
    <div className="arcade-work arcade-work--prism">
      <Stats stats={ [['Score', state.score], ['Lines', state.lines], ['Time', formatClock(state.seconds), state.seconds <= 10]] } />
      <div className="arcade-prism-stage">
        <div className="arcade-prism-board" role="img" aria-label="Falling blocks board">
          {state.cells.map((type, index) => (
            <i key={index} data-piece={Math.abs(type) || undefined} data-ghost={type < 0 || undefined} />
          ))}
        </div>
        <div className="arcade-prism-rail">
          <div className="arcade-prism-preview"><span>Held</span><Piece type={state.hold} /></div>
          <div className="arcade-prism-preview" aria-label="Next pieces">
            <span>Next</span>
            {state.next.map((type, index) => <Piece key={index} type={type} />)}
          </div>
          <span className="arcade-prism-level">Level {state.level}</span>
          <span className="arcade-prism-clear" role="status">{state.banner}</span>
        </div>
      </div>
      <div className="arcade-controls">
        <div className="arcade-prism-buttons" role="group" aria-label="Piece controls">
          {(Object.keys(actions) as Action[]).map(action => (
            <button key={action} type="button" data-prism-action={action}
              className={action === 'hardDrop' ? 'mobile-btn mobile-btn--primary' : 'mobile-btn'}
              aria-label={actions[action].name} disabled={!running || (action === 'holdPiece' && state.holdLocked)}
              onClick={event => { if (!repeats(action) || event.detail === 0) input(action) }}
              onPointerDown={event => {
                if (!repeats(action) || !event.isPrimary || event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                held.current.set(event.pointerId, { action, due: engine.tickCount + 10 })
                input(action)
              }}
              onLostPointerCapture={event => { held.current.delete(event.pointerId) }}
              onPointerUp={event => { held.current.delete(event.pointerId) }}
              onPointerCancel={event => { held.current.delete(event.pointerId) }}>
              {actions[action].text}
            </button>
          ))}
        </div>
        <SoundButton {...sound} disabled={paused} />
      </div>
    </div>
  )
}
