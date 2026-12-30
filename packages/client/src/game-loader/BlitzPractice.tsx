import { PracticeChoice, PracticeFold, PracticeInvite, PracticeLobby } from './PracticeLobby'
import { useEffect, useRef, useState } from 'react'
import { Blitz2048Module, drills, lessons } from '@derasarium/games/2048-blitz'
import {
  blitzBadges,
  blitzBook,
  blitzDay,
  claimDaily,
  dailySeed,
  keepClassic,
  resumeClassic,
  saveBlitz,
  type BlitzResult,
  type Tape,
} from '../lib/blitzProgress'
import { progressPrefix } from '../lib/playerProgress'
import { ProgressReceipt } from '../components/ProgressActivity'
import { usePracticeActivity } from './usePracticeActivity'
import { RunStats, Replay } from './BlitzReplay'
import './blitz-arena.css'
type Session = {
  seed: number
  mode: string
  duration: number
  official?: number
  initial?: number[]
  lesson?: number
  resume?: Tape
  best: number
}
type Props = { identity: string; exit: () => void; invite?: () => void }
const modes = [
  ['Blitz', 'tile', 'Score as much as you can in two minutes.'],
  ['Classic', 'infinity', 'No clock. Save and resume anytime.'],
  ['Sprint', 'bolt', 'Beat your best in 60 seconds.'],
  ['Daily', 'calendar', 'Your first two-minute run each UTC day counts.'],
  ['Tutorial', 'training', 'Learn to merge, manage space and recover.'],
  ['Training', 'target', 'Try tricky boards with undo and hints.'],
] as const
function Active({
  config,
  menu,
  done,
  prefix,
}: {
  config: Session
  menu: () => void
  done: (r: BlitzResult) => void
  prefix: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const { start, end } = usePracticeActivity('2048-blitz')
  useEffect(() => {
    const m = new Blitz2048Module()
    m.configure({
      ...config,
      menu,
      save: config.mode === 'Classic' ? (t) => keepClassic(prefix, t) : undefined,
      done: (state, tape, times) => {
        end(true)
        const r = { state, tape, times, mode: config.mode, day: config.official, id: crypto.randomUUID() }
        saveBlitz(prefix, r)
        done(r)
      },
    })
    m.init(host.current!, 'practice', null, config.seed)
    m.start()
    start()
    return () => m.destroy()
  }, [config, prefix, start, end, menu, done])
  return <div className="ac-game-shell__stage" ref={host} />
}
export default function BlitzPractice({ identity, exit, invite }: Props) {
  const prefix = progressPrefix(identity)
  const [config, set] = useState<Session>()
  const [result, finish] = useState<BlitzResult>()
  const [review, open] = useState<Tape>()
  const book = blitzBook(prefix),
    resume = resumeClassic(prefix),
    day = blitzDay()
  const badges = blitzBadges(book)
  const [choose, pick] = useState('')
  const [menu] = useState(() => () => {
    set(undefined)
    finish(undefined)
    open(undefined)
    pick('')
  })
  const [done] = useState(() => (r: BlitzResult) => finish(r))
  function begin(mode: string, opts: Partial<Session> = {}) {
    let official: number | undefined
    if (mode === 'Daily') {
      const today = blitzDay()
      if (claimDaily(prefix, today)) official = today
      else mode = 'Daily retry'
      opts.seed = dailySeed(today)
    }
    if (mode === 'Classic' && !opts.resume) keepClassic(prefix, null)
    set({
      mode,
      duration: mode === 'Sprint' ? 60000 : ['Classic', 'Training', 'Tutorial'].includes(mode) ? 0 : 120000,
      seed: Math.floor(Math.random() * 4294967296),
      best: book.best[mode] ?? 0,
      official,
      ...opts,
    })
    finish(undefined)
    pick('')
  }
  const s = result?.state
  useEffect(() => {
    if (!result || !config) return
    const key = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.defaultPrevented ||
        (e.target instanceof Element && e.target.closest('input,select,button,summary'))
      )
        return
      if (e.code === 'Escape') menu()
      if (e.code === 'Enter' || e.code === 'KeyR') document.getElementById('bz-again')?.click()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [result, config, menu])
  const active = !!config && !result
  function modeNote(mode: (typeof modes)[number][0]) {
    if (mode === 'Tutorial') return `${lessons.length} lessons`
    if (mode === 'Training') return 'Untimed · no records'
    if (mode === 'Classic' && resume) return 'Resume available'
    if (mode === 'Daily') {
      const score = book.days[day]
      if (score === undefined) return undefined
      if (score < 0) return 'Attempt used · practice only'
      return `Today · ${score.toLocaleString('en-US')} points`
    }
    if (book.best[mode] !== undefined) return 'Best · ' + book.best[mode].toLocaleString('en-US')
    return mode === 'Blitz' ? 'Set a personal best' : undefined
  }

  function choices() {
    if (choose === 'Tutorial')
      return (
        <PracticeLobby
          gameId="2048-blitz"
          title="Learn to merge"
          description="Choose a lesson to try on the board."
        >
          {lessons.map(([name, desc], lesson) => (
            <PracticeChoice
              key={name}
              icon="training"
              title={`${lesson + 1}. ${name}`}
              hint={desc}
              onClick={() => begin('Tutorial', { lesson })}
            />
          ))}
          <PracticeChoice icon="bolt" title="Skip to Blitz" onClick={() => begin('Blitz')} />
        </PracticeLobby>
      )
    if (choose === 'Training')
      return (
        <PracticeLobby
          gameId="2048-blitz"
          title="Training"
          description="Take your time. Hints and undo are on, records are off."
        >
          <PracticeChoice primary icon="tile" title="Fresh board" onClick={() => begin('Training')} />
          {drills.map((d) => (
            <PracticeChoice
              key={d.name}
              icon="puzzle"
              title={d.name}
              onClick={() => begin('Training', { initial: d.board })}
            />
          ))}
        </PracticeLobby>
      )
    if (choose === 'Classic' && resume)
      return (
        <PracticeLobby
          gameId="2048-blitz"
          title="Classic"
          description="You have a saved board on this device."
        >
          <PracticeChoice
            primary
            icon="tile"
            title="Resume Classic"
            hint="Continue where you left off."
            onClick={() => begin('Classic', { resume, seed: resume.seed })}
          />
          <PracticeChoice
            icon="grid"
            title="Start fresh"
            hint="Replaces your saved board."
            onClick={() => begin('Classic')}
          />
        </PracticeLobby>
      )
    return (
      <PracticeLobby
        gameId="2048-blitz"
        title="2048 Blitz"
        description="Slide matching tiles together. Each merge adds the new tile’s value to your score."
        footer={
          <>
            <PracticeFold
              compact
              icon="trophy"
              title="Records & achievements"
              shortTitle="Records"
              meta={`${badges.filter((b) => b.value >= b.target).length}/${badges.length}`}
            >
              <p>
                Largest move +{book.single} · Highest tile {book.tile} · Duel wins {book.wins}
              </p>
              <p>
                {[512, 1024, 2048]
                  .map(
                    (n) =>
                      n +
                      ' in ' +
                      (book.fast[n] !== undefined ? (book.fast[n] / 1000).toFixed(1) + 's' : '—'),
                  )
                  .join(' · ')}
              </p>
              {badges.map((b) => (
                <p key={b.id}>
                  <strong>{b.title}</strong> · {b.description} ·{' '}
                  {b.value >= b.target ? '✓' : b.value + '/' + b.target}
                </p>
              ))}
            </PracticeFold>
            <PracticeFold compact icon="history" title="Replays & daily history" shortTitle="Replays">
              <div className="pl-actions">
                {book.history.map((h, i) => (
                  <button type="button" className="ac-btn ac-btn--ghost" key={i} onClick={() => open(h.tape)}>
                    {h.mode} · {h.score} pts
                  </button>
                ))}
              </div>
              {!book.history.length && <p>Finish a run to save a replay here.</p>}
              {Object.entries(book.days)
                .reverse()
                .slice(0, 30)
                .map(([d, v]) => (
                  <p key={d}>
                    {new Date(+d * 86400000).toISOString().slice(0, 10)} ·{' '}
                    {v < 0 ? 'Attempt used' : v + ' points'}
                  </p>
                ))}
            </PracticeFold>
            <PracticeFold compact icon="book" title="Controls & rules" shortTitle="Controls">
              <p>
                Swipe once per move, use WASD or arrows, or enable the directional pad. P pauses practice, R
                restarts and M toggles sound. Training adds Z to undo and H for a hint.
              </p>
              <p>
                A successful slide spawns a 2 or 4. Each tile merges once per move. Double and triple merges
                add the value of each new tile. Play ends at the deadline or when there are no moves left.
                Duels share a starting board and random sequence. Moves change where tiles can appear. Highest
                score wins.
              </p>
            </PracticeFold>
            <PracticeInvite onClick={invite} />
          </>
        }
      >
        {modes.map(([mode, icon, hint]) => (
          <PracticeChoice
            key={mode}
            icon={icon}
            primary={mode === 'Blitz'}
            title={
              mode === 'Daily' ? (book.days[day] === undefined ? 'Daily Challenge' : 'Daily retry') : mode
            }
            hint={
              mode === 'Daily' && book.days[day] !== undefined
                ? 'Practice without changing today’s score.'
                : hint
            }
            meta={modeNote(mode)}
            onClick={() =>
              mode === 'Training' || mode === 'Tutorial' || (mode === 'Classic' && resume)
                ? pick(mode)
                : begin(mode)
            }
          />
        ))}
      </PracticeLobby>
    )
  }

  return (
    <div className="ac-game-shell" data-practice="2048-blitz">
      <div className="ac-game-shell__header">
        <strong>
          2048 Blitz · {review ? 'Replay' : config?.mode === 'Blitz' ? '120s' : (config?.mode ?? 'Practice')}
        </strong>
        <button
          className="ac-btn ac-btn--ghost"
          onClick={active || (!config && !review && !choose) ? exit : menu}
        >
          {active || (!config && !review && !choose) ? 'Exit' : 'Practice menu'}
        </button>
      </div>
      {active ? (
        <Active prefix={prefix} config={config} menu={menu} done={done} />
      ) : review || result ? (
        <div className="bz-lobby">
          <div className="bz-card">
            {review ? (
              <>
                <h2>Run review</h2>
                <Replay tape={review} />
                <button onClick={menu}>Practice menu</button>
              </>
            ) : config && result && s ? (
              <>
                <span className="bz-kicker">
                  {s.cause === 'time' ? 'Time up' : 'No moves left'} · {result.mode}
                </span>
                <h2>{s.score.toLocaleString('en-US')} points</h2>
                {config.mode !== 'Daily retry' && (
                  <p>
                    {s.score > config.best ? 'New personal best · ' : ''}Previous best{' '}
                    {config.best.toLocaleString('en-US')}
                  </p>
                )}
                <div className="bz-actions">
                  <button
                    id="bz-again"
                    onClick={() =>
                      begin(
                        config.mode === 'Daily' ? 'Daily retry' : config.mode,
                        config.mode.startsWith('Daily') ? { seed: config.seed } : {},
                      )
                    }
                  >
                    {config.mode.startsWith('Daily') ? 'Practice this daily' : 'Play again'}
                  </button>
                  {!config.mode.startsWith('Daily') && (
                    <button onClick={() => begin(config.mode, { seed: config.seed })}>Retry same seed</button>
                  )}
                  <button onClick={menu}>Practice menu</button>
                  {invite && <button onClick={invite}>Challenge a friend</button>}
                  <button onClick={exit}>Back to hub</button>
                </div>
                {result.mode !== 'Daily retry' && <ProgressReceipt gameId="2048-blitz" />}
                <div className="bz-summary">
                  <Replay tape={result.tape} />
                  <RunStats s={s} />
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="ac-game-shell__stage" key={choose}>{choices()}</div>
      )}
    </div>
  )
}
