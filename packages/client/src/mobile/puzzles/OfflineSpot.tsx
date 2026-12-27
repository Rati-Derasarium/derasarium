import { useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { SPOT_HIT, SPOT_MISS, SPOT_ROUNDS, SPOT_TARGETS } from '@derasarium/shared'
import RoundResult from '../RoundResult'
import Postcard from './Postcard'
import { advance, initial, makeTour, places, points, tap } from './spotRules'
import type { PuzzleProps } from './OfflineLexi'
import './puzzles.css'

const center = { x: 240, y: 150 }
const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }

export default function OfflineSpot({ seed, paused, onFinish, onLibrary, onReplay }: PuzzleProps) {
  const tour = useMemo(() => makeTour(seed), [seed])
  const [game, setGame] = useState(initial)
  const [cursor, setCursor] = useState<typeof center | null>(null)
  const { at, phase, found, score, hits, miss, left } = game
  const { scene, changes, flip } = tour[at]
  const other = useMemo(() => points.map((_, i) => i)
    .filter(i => changes.includes(i) !== flip.includes(i)), [changes, flip])
  const locked = paused || phase !== 'play'

  useLayoutEffect(() => {
    if (paused || phase === 'done') return
    let last = performance.now()
    const interval = window.setInterval(() => {
      const now = performance.now()
      const elapsed = now - last
      last = now
      setGame(current => advance(current, elapsed))
    }, 80)
    return () => window.clearInterval(interval)
  }, [paused, phase])
  useEffect(() => {
    if (phase === 'done') onFinish()
  }, [phase, onFinish])

  function inspect(x: number, y: number) {
    if (!locked) setGame(current => tap(current, changes, x, y))
  }
  function choose(event: MouseEvent<HTMLButtonElement>) {
    if (!event.detail) return inspect((cursor ?? center).x, (cursor ?? center).y)
    const rect = event.currentTarget.getBoundingClientRect()
    setCursor(null)
    inspect((event.clientX - rect.left) * 480 / rect.width, (event.clientY - rect.top) * 300 / rect.height)
  }
  function move(event: KeyboardEvent) {
    if (!(event.key in arrows)) return
    event.preventDefault()
    const [dx, dy] = arrows[event.key as keyof typeof arrows]
    const step = event.shiftKey ? 36 : 12
    setCursor(point => ({
      x: Math.max(0, Math.min(480, (point?.x ?? center.x) + dx * step)),
      y: Math.max(0, Math.min(300, (point?.y ?? center.y) + dy * step)),
    }))
  }
  if (phase === 'done') {
    return <RoundResult title="Tour complete" onLibrary={onLibrary} onReplay={onReplay}>
      <p>{hits} of {SPOT_ROUNDS * SPOT_TARGETS} differences found</p><strong>{score} points</strong>
    </RoundResult>
  }
  return <section className="local-spot">
    <div className="local-spot__info">
      <div><small>Round {at + 1} of {SPOT_ROUNDS}</small><strong>{places[scene]}</strong></div>
      <div><small>Score</small><strong>{score}</strong></div>
      <div><small>{phase === 'play' ? 'Time left' : 'Reveal'}</small><strong role="timer">{Math.ceil(left / 1000)}s</strong></div>
    </div>
    <div className="local-spot__pair">
      {[flip, other].map((variants, i) => (
        <button key={i} className="local-spot__picture" type="button" disabled={locked}
          aria-label={`Picture ${i + 1}. Tap a difference or use arrow keys and Enter.`}
          onKeyDown={move} onClick={choose} onBlur={() => setCursor(null)}>
          <svg aria-hidden="true" viewBox="0 0 480 300">
            <Postcard scene={scene} variants={variants} />
            {(phase === 'play' ? found : changes).map(index => {
              const [x, y] = points[index]
              return <g key={index}>
                <circle cx={x} cy={y} r={35} stroke="#123337" strokeWidth="8" fill="none" />
                <circle cx={x} cy={y} r={35} stroke={found.includes(index) ? '#61ffc8' : '#ffda55'} strokeWidth="4" fill="none" />
              </g>
            })}
            {miss && <path transform={`translate(${miss.join(' ')})`} d="M-12-12L12 12M-12 12L12-12" stroke="#db311e" strokeWidth="7" />}
            {cursor && <circle cx={cursor.x} cy={cursor.y} r={12} stroke="#fff" strokeWidth="3" fill="#11334488" />}
          </svg>
        </button>
      ))}
    </div>
    <div className="local-spot__count" role="status">
      <strong>{found.length} / {SPOT_TARGETS} found</strong>
      <span>{phase === 'play' ? `+${SPOT_HIT} per find · −${SPOT_MISS} per miss` : 'Missed spots are gold'}</span>
    </div>
    <p>Tap a difference in either picture.</p>
  </section>
}
