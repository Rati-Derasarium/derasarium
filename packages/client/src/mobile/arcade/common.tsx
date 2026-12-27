import { useLayoutEffect, useRef, type ReactNode } from 'react'
import RoundResult from '../RoundResult'
import { directions, type Direction } from './runtime'

const arrow: Record<Direction, string> = { up: '↑', left: '←', down: '↓', right: '→' }

export function SoundButton({ enabled, toggle, disabled }: { enabled: boolean; toggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="mobile-btn arcade-sound" aria-pressed={enabled} disabled={disabled} onClick={toggle}>
      Sound {enabled ? 'on' : 'off'}
    </button>
  )
}

export function DirectionPad({ action, disabled, move, cross = false }: {
  action: 'Move' | 'Turn'
  disabled: boolean
  move: (direction: Direction) => void
  cross?: boolean
}) {
  return (
    <div className={cross ? 'arcade-dpad arcade-dpad--cross' : 'arcade-dpad'} role="group" aria-label="Direction controls">
      {directions.map(direction => (
        <button key={direction} className="mobile-btn" type="button" data-direction={direction}
          aria-label={`${action} ${direction}`} disabled={disabled} onClick={() => move(direction)}>
          <span aria-hidden="true">{arrow[direction]}</span>
        </button>
      ))}
    </div>
  )
}

type Stat = readonly [label: string, value: string | number, alert?: boolean]

export function Stats({ stats, result = false }: { stats: readonly Stat[]; result?: boolean }) {
  return (
    <dl className={result ? 'mobile-result__stats' : 'arcade-stats'}>
      {stats.map(([label, value, alert]) => (
        <div key={label} data-alert={alert || undefined}><dt>{label}</dt><dd>{typeof value === 'number' ? value.toLocaleString('en-US') : value}</dd></div>
      ))}
    </dl>
  )
}

export function ArcadeResult({ title, stats, children, onFinish, onReplay, onLibrary, showTrophy }: {
  title: string
  stats: readonly Stat[]
  children?: ReactNode
  onFinish: () => void
  onReplay: () => void
  onLibrary: () => void
  showTrophy?: boolean
}) {
  const notified = useRef(false)
  useLayoutEffect(() => {
    if (notified.current) return
    notified.current = true
    onFinish()
  }, [onFinish])
  return (
    <RoundResult title={title} onReplay={onReplay} onLibrary={onLibrary} showTrophy={showTrophy}>
      {children}
      <Stats stats={stats} result />
    </RoundResult>
  )
}
