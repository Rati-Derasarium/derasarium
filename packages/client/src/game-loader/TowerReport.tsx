import type { AuthoritySnapshot, TowerSnapshot } from '@derasarium/shared'
import { useState } from 'react'
import {
  BoltIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  GamepadIcon,
  PlayIcon,
  TrendingIcon,
  TrophyIcon,
} from '../components/icons'
import { towerBook, towerBadges } from '../lib/towerProgress'
import './tower.css'

const modes = [
  ['Endless', 'Build as high as you can.', TrendingIcon],
  ['Blitz', 'Race the 90-second clock.', BoltIcon],
  ['Tutorial', 'Learn both axes in five guided drops.', GamepadIcon],
  ['Precision', 'Practice timing at 70% speed.', EyeIcon],
] as const

export function TowerMenu({ prefix, play }: { prefix: string; play: (name: string) => void }) {
  const book = towerBook(prefix),
    badges = towerBadges(book)
  return (
    <section className="st-menu st-menu--practice" aria-labelledby="st-menu-title">
      <div className="st-menu-content">
        <header className="st-menu-heading">
          <span className="st-kicker">Practice</span>
          <h2 id="st-menu-title">Stack Tower</h2>
          <p>
            Tap or press Space to drop. Movement switches between X and Z. Match the edges to keep your footprint.
          </p>
        </header>

        <div className="st-modes" role="group" aria-label="Practice modes">
          {modes.map(([name, hint, Icon]) => {
            const best = book.bests[name]
            return (
              <button type="button" className="st-mode-option" key={name} onClick={() => play(name)}>
                <Icon size={19} className="st-mode-icon" />
                <span className="st-mode-copy">
                  <strong>{name}</strong>
                  <span>{hint}</span>
                  <small>
                    {best
                      ? 'Best · ' + best.height + ' floors / ' + best.score.toLocaleString('en-US') + ' pts'
                      : name === 'Tutorial' || name === 'Precision'
                        ? 'Training · no records'
                        : 'Set a personal best'}
                  </small>
                </span>
                {name === 'Endless' ? <PlayIcon size={18} /> : <ChevronRightIcon size={18} />}
              </button>
            )
          })}
        </div>

        <div className="st-menu-extras">
          <details>
            <summary>
              <GamepadIcon size={16} /> Scoring &amp; controls <ChevronDownIcon />
            </summary>
            <p>
              Tap the scene or Drop, or use Space, Enter or ↓. P pauses practice. Overhangs fall away.
              Less than 24 units of support ends the run unless the block snaps into place within 6% of center.
            </p>
            <p>
              Each floor earns 100. Perfect adds 50, plus 25 per extra perfect up to 200. Seven in a row
              restore 15 units when there’s room. Every tenth floor adds 250 and every fiftieth adds
              another 500. Free duels end after 20 seconds without a drop for that player. Tournaments use
              Classic single-axis rules.
            </p>
          </details>
          <details>
            <summary>
              <TrophyIcon size={16} /> Achievements · {badges.filter(([, v, t]) => v >= t).length}/{badges.length}
              <ChevronDownIcon />
            </summary>
            <ul className="st-badges">
              {badges.map(([name, value, target]) => (
                <li key={name}>
                  <span>{name}</span>
                  {value >= target ? (
                    <span className="st-badge-complete"><CheckIcon /> Earned</span>
                  ) : (
                    <span>{value} / {target}</span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </section>
  )
}

export function TowerReport({
  s,
  mode,
  best,
  replay,
}: {
  s: TowerSnapshot
  mode: string
  best: number
  replay: TowerSnapshot[]
}) {
  const [step, setStep] = useState(replay.length - 1)
  const shot = replay[step],
    last = shot?.last
  const top = s.blocks.at(-1)!
  const record = best < top.level && ['Endless', 'Blitz'].includes(mode)
  const below = shot?.blocks.at(last?.grade === 'miss' ? -1 : -2)
  const size = below && (last?.axis === 'x' ? below.w : below.d)
  const reason =
    s.last?.grade === 'miss'
      ? 'Missed ' + (s.last.early ? 'early' : 'late')
      : mode === 'Blitz'
        ? 'Time up'
        : 'Complete'
  const metrics = [
    ['Perfects', s.perfects],
    ['Best streak', s.best],
    ['Restored', s.recoveries],
    ['Alignment', Math.round(100 * s.accuracy) + '%'],
    ['Mean error', s.meanError.toFixed(1) + ' units'],
    ['Area left', Math.round((top.w * top.d) / 900) + '%'],
  ] as const
  return (
    <section className="st-report" aria-labelledby="st-report-title">
      <header className="st-report-heading">
        <div className="st-report-meta">
          <span className="st-kicker">{mode} · {reason}</span>
          {record && <span className="st-record"><TrophyIcon size={14} /> New best</span>}
        </div>
        <h2 id="st-report-title">
          <span>{top.level} <small>{top.level === 1 ? 'floor' : 'floors'}</small></span>
          <span>{s.score.toLocaleString('en-US')} <small>pts</small></span>
        </h2>
      </header>
      <dl className="st-run-metrics">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {last && size && (
        <section className="st-analysis" aria-labelledby="st-review-heading">
          <div className="st-review-line">
            <h3 id="st-review-heading">Drop review</h3>
            <span>Floor {last.block.level} · {last.axis.toUpperCase()} · {last.grade} +{last.points}</span>
          </div>
          <div className="st-track" aria-hidden="true">
            <i style={{ left: 50 + last.offset / 10 + '%', width: size / 10 + '%' }} />
            <i style={{ width: size / 10 + '%' }} />
          </div>
          <div className="st-review-line">
            <span>{Math.abs(last.offset).toFixed(1)} units {last.early ? 'early' : 'late'}</span>
            <span>{step + 1} / {replay.length}</span>
          </div>
          <input
            type="range"
            aria-label="Review drop"
            min="0"
            max={replay.length - 1}
            value={step}
            onChange={(e) => setStep(+e.target.value)}
          />
        </section>
      )}
    </section>
  )
}

export function TowerDuelReport({ frame }: { frame: AuthoritySnapshot }) {
  const s = frame.stack,
    r = frame.stackRival
  if (!s || !r) return null
  const reason =
    s.last?.grade === 'miss'
      ? 'Missed ' + (s.last.early ? 'early' : 'late')
      : s.over && frame.ticksRemaining
        ? 'No drop for 20 seconds'
        : !frame.ticksRemaining
          ? 'Time up'
          : ''
  const metrics = [
    ['Score', s.score.toLocaleString('en-US'), r.score.toLocaleString('en-US')],
    ['Floors', s.blocks.at(-1)!.level, r.height],
    ['Perfects', s.perfects, r.perfects],
    ['Best streak', s.best, r.best],
    ['Alignment', Math.round(s.accuracy * 100) + '%', Math.round(r.accuracy * 100) + '%'],
  ] as const
  return (
    <div className="st-comparison">
      <table aria-label="Duel results">
        <thead>
          <tr>
            <td />
            <th scope="col">You</th>
            <th scope="col">{r.name}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, you, rival]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{you}</td>
              <td>{rival}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {reason && <p>{reason}</p>}
    </div>
  )
}
