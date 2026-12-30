import { PracticeChoice, PracticeFold, PracticeInvite, PracticeLobby } from './PracticeLobby'
import { useEffect, useRef, useState } from 'react'
import {
  MEMORY_HEIST_GAME_ID,
  MEMORY_HEIST_ROUNDS,
  type MemoryHeistQuestionKind,
  type MemoryHeistRoundReveal,
} from '@derasarium/shared'
import { generateMemoryHeistMatch, type MemoryHeistRoundSecret } from '@derasarium/games/memory-heist/constants'
import { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'
import { ProgressReceipt } from '../components/ProgressActivity'
import { progressPrefix } from '../lib/playerProgress'
import {
  claimHeistDaily, heistBadges, heistDailySeed, heistDay, heistSeconds, readHeistProgress, saveHeistRun,
  type HeistLesson, type HeistMode, type HeistRun,
} from '../lib/heistProgress'
import { HeistCaseReview, HeistStage, type HeistView } from './HeistStage'
import { useHeistArtwork } from './HeistArtwork'
import { usePracticeActivity } from './usePracticeActivity'

const modes = {
  classic: { icon: 'vault', title: 'Classic', description: 'Study six photos and four illustrated scenes across five difficulty levels.' },
  photos: { icon: 'eye', title: 'Photo Files', description: 'Ten real photos. Look for people, objects and details.' },
  daily: { icon: 'calendar', title: 'UTC Daily', description: 'Only your first attempt each day counts.' },
  academy: { icon: 'training', title: 'Detective Academy', description: 'Practice four observation skills.' },
  endless: { icon: 'infinity', title: 'Endless', description: 'Keep going until your third miss.' },
  changes: { icon: 'clue', title: 'Spot the Difference', description: 'Compare two scenes and find what changed.' },
  perfect: { icon: 'diamond', title: 'Perfect Recall', description: 'Solve ten clues without a mistake.' },
} as const satisfies Record<HeistMode, { icon: string; title: string; description: string }>

const lessons = {
  colors: { title: 'Getaway cars', kind: 'car_color', hint: 'Scan the cars left to right. Match each position with its color.' },
  hats: { title: 'Hats in the crowd', kind: 'hat_count', hint: 'Sweep the crowd once from left to right. Count hats and skip bare heads.' },
  changes: { title: 'Missing objects', kind: 'missing_object', hint: 'Read the scene like a map. Remember each object and its position, then compare the second frame.' },
  pin: { title: 'Diamond locations', kind: 'diamond_location', hint: 'Find the diamond and note which landmark it sits beside. Place your pin relative to that landmark on the blueprint.' },
} satisfies Record<HeistLesson, { title: string; kind: MemoryHeistQuestionKind; hint: string }>

const categoryTitles: Record<MemoryHeistQuestionKind, string> = {
  'case-workbench': 'Tools', 'case-palette': 'Art supplies', 'case-pasta': 'Ingredients', 'case-picnic': 'Picnic gear',
  'case-memo': 'Stationery', 'case-breakfast': 'Breakfast table', 'case-windows': 'Window cleaners',
  'case-promenade': 'Clothing', 'case-peloton': 'Cyclists', 'case-project': 'Teamwork', 'case-shore': 'Beach', 'case-bicycle': 'Courtyard',
  car_color: 'Getaway car colors', hat_count: 'Hat counts', missing_object: 'Missing objects', diamond_location: 'Diamond pins',
  object_count: 'Object counts', leftmost_object: 'Leftmost objects', object_row: 'Object rows', object_neighbor: 'Neighboring objects',
  object_pair: 'Object pairs', clock_time: 'Clock times', person_count: 'People counts', carrying_count: 'Carrying counts',
  carrier_side: 'Carrier positions', hat_style: 'Hat styles', person_direction: 'Facing direction', car_count: 'Car counts',
  lit_car: 'Headlights', diamond_zone: 'Diamond zones', added_object: 'Added objects', moved_object: 'Moved objects',
  changed_hat: 'Changed hats', switched_lights: 'Switched headlights', swapped_objects: 'Swapped objects', item_display: 'Object displays',
}

type PracticeOptions = { identity: string; exit: () => void; invite?: () => void }
type Session = { mode: HeistMode; seed: number; id: string; day?: number; lesson?: HeistLesson }
type PracticeResult = { rounds: MemoryHeistRoundReveal[]; run: HeistRun; recorded: boolean }

function combination(round: MemoryHeistRoundSecret) {
  const scene = round.sceneBefore
  return [scene.locale, round.kind, round.correctAnswerLabel, scene.cars.map(car => car.colorId).join('-'),
    scene.props.map(prop => prop.kind).join('-'), scene.diamond.x.toFixed(1), scene.diamond.y.toFixed(1)].join('/')
}

function freshSeed(book: ReturnType<typeof readHeistProgress>, mode: HeistMode, lesson?: HeistLesson) {
  const recent = new Set(book.combinations)
  const seeds = new Set(book.history.map(run => run.seed))
  const random = new Uint32Array(1)
  for (let attempt = 0; attempt < 12; attempt++) {
    crypto.getRandomValues(random)
    const seed = random[0]
    const rounds = generateMemoryHeistMatch(seed, lesson ? 1 : MEMORY_HEIST_ROUNDS, lesson ? 'academy' : mode === 'photos' ? 'photos' : mode === 'changes' ? 'changes' : 'standard', lesson ? lessons[lesson].kind : undefined)
    if (!seeds.has(seed) && rounds.every(round => !recent.has(combination(round)))) return seed
  }
  return random[0]
}

function summarize(session: Session, rounds: MemoryHeistRoundReveal[], combinations: string[]): HeistRun {
  let correct = 0
  let correctMs = 0
  let streak = 0
  let bestStreak = 0
  const categories: HeistRun['categories'] = {}
  for (const round of rounds) {
    const category = categories[round.kind] ?? { correct: 0, total: 0 }
    category.total++
    if (round.p1.correct) {
      category.correct++
      correct++
      correctMs += round.p1.answerTimeMs
      streak++
      bestStreak = Math.max(bestStreak, streak)
    } else streak = 0
    categories[round.kind] = category
  }
  return { ...session, rounds: rounds.length, correct, correctMs, bestStreak, categories, combinations }
}

function createEngine(session: Session, chunk = 0) {
  const count = session.lesson ? 1 : session.mode === 'endless' ? MEMORY_HEIST_ROUNDS * 2 : MEMORY_HEIST_ROUNDS
  const seed = (session.seed + Math.imul(chunk, 0x9e3779b9)) >>> 0
  const engine = new MemoryHeistEngine(seed, count, session.lesson ? 'academy' : session.mode === 'photos' ? 'photos' : session.mode === 'changes' ? 'changes' : 'standard', session.lesson ? lessons[session.lesson].kind : undefined)
  engine.cleanStage = true
  engine.showRevealPins = false
  if (session.lesson) engine.observeDurationMs += 2000
  return engine
}

function PracticeRun({ session, prefix, close, finish }: {
  session: Session
  prefix: string
  close: () => void
  finish: (result: PracticeResult) => void
}) {
  const { start, end } = usePracticeActivity(MEMORY_HEIST_GAME_ID)
  const [engine, setEngine] = useState(() => createEngine(session))
  const { artwork, index: loadedRound } = useHeistArtwork(engine)
  const rounds = useRef<MemoryHeistRoundReveal[]>([])
  const combinations = useRef<string[]>([])
  const recordedDaily = useRef(true)
  const chunk = useRef(0)
  const [playing, setPlaying] = useState(false)
  const [began, setBegan] = useState(false)
  const [view, setView] = useState<HeistView | null>(null)
  const finished = useRef(false)

  useEffect(() => {
    const hide = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])

  useEffect(() => {
    if (!playing || artwork !== 'ready') return
    engine.preparePracticeExtras(loadedRound)
    let frame = 0
    let prior = performance.now()
    let paintAt = 0
    let lastKey = ''
    const completed = () => {
      if (finished.current) return
      finished.current = true
      end(true)
      const run = summarize(session, rounds.current, combinations.current)
      if (recordedDaily.current) saveHeistRun(prefix, run)
      finish({ rounds: rounds.current, run, recorded: recordedDaily.current })
    }

    function tick(now: number) {
      const elapsed = Math.min(0.095, Math.max(0, (now - prior) / 1000))
      prior = now
      // Skip can advance the engine between frames. Wait for the new
      // round's image before consuming any of its observation window.
      if (engine.roundIndex === loadedRound) engine.update(elapsed)
      if (engine.activeReveal && engine.phase === 'reveal') {
        const index = chunk.current * MEMORY_HEIST_ROUNDS * 2 + engine.roundIndex
        if (rounds.current.length === index) {
          rounds.current.push({ ...engine.activeReveal, roundIndex: index })
          const secret = engine.getCurrentRoundSecret()
          if (secret) combinations.current.push(combination(secret))
        }
      }
      const correct = rounds.current.filter(round => round.p1.correct)
      const misses = rounds.current.length - correct.length
      const earlyEnd = session.mode === 'perfect' ? misses >= 1 : session.mode === 'endless' && misses >= 3
      if (engine.gameOver || (earlyEnd && engine.phase !== 'reveal')) {
        if (session.mode === 'endless' && !earlyEnd) {
          chunk.current++
          setEngine(createEngine(session, chunk.current))
        } else completed()
        return
      }
      const key = [engine.roundIndex, engine.phase, engine.sceneVariant].join(':')
      if (now >= paintAt || key !== lastKey) {
        lastKey = key
        paintAt = now + 65
        const index = chunk.current * MEMORY_HEIST_ROUNDS * 2 + engine.roundIndex
        const duration = engine.phase === 'observe' ? engine.observeDurationMs
          : engine.phase === 'question' ? engine.questionDurationMs : engine.revealDurationMs
        setView({
          phase: engine.phase,
          round: index + 1,
          practiceIndex: engine.roundIndex,
          total: session.mode === 'endless' ? 0 : engine.totalRounds,
          difficulty: engine.difficulty,
          remaining: engine.remainingMs,
          duration,
          sceneVariant: engine.sceneVariant,
          question: engine.activeQuestion,
          reveal: engine.activeReveal,
          closing: earlyEnd,
          players: [{ name: 'You', correct: correct.length, correctMs: correct.reduce((time, round) => time + round.p1.answerTimeMs, 0) }],
        })
      }
      if (engine.roundIndex === loadedRound) frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, engine, artwork, loadedRound, session, finish, prefix, end])

  const label = session.lesson ? lessons[session.lesson].title : modes[session.mode].title
  if (!playing || !view) {
    return (
      <section className="heist-shell heist-briefing">
        <img fetchPriority="low" className="heist-brief-art" src="/games/memory-heist/vault.webp" alt="" />
        <div>
          <h1>{began ? 'Case paused' : label}</h1>
          <p>{session.lesson ? lessons[session.lesson].hint : modes[session.mode].description}</p>
          {session.mode === 'daily' && !began && <p>The first attempt is recorded even if you leave early. Further attempts are practice.</p>}
          <div className="heist-actions">
            <button className="heist-button heist-primary" type="button" disabled={artwork !== 'ready'} onClick={() => {
              if (!began) {
                if (session.day !== undefined) recordedDaily.current = claimHeistDaily(prefix, session.day, session.id)
                start()
              }
              setBegan(true)
              setPlaying(true)
            }}>{artwork === 'failed' ? 'Reconnecting…' : artwork !== 'ready' ? 'Loading scene…' : began ? 'Resume case' : 'Open case'}</button>
            <button className="heist-button" type="button" onClick={close}>Case desk</button>
          </div>
        </div>
      </section>
    )
  }
  return (
    <HeistStage practice engine={engine} view={view} label={label} artwork={artwork}
      hint={session.lesson && lessons[session.lesson].hint}
      submit={answer => engine.submitPracticeAnswer(answer)}
      skip={() => { if (engine.phase === 'reveal') engine.skipReveal() }}
      actions={<button className="heist-button" type="button" onClick={() => setPlaying(false)}>Pause</button>}
    />
  )
}

function CaseDesk({
  prefix,
  exit,
  invite,
  launch,
}: Omit<PracticeOptions, 'identity'> & {
  prefix: string
  launch: (mode: HeistMode, lesson?: HeistLesson) => void
}) {
  const [academy, setAcademy] = useState(false)
  const book = readHeistProgress(prefix)
  const day = heistDay()
  const today = book.daily[day]
  const cases = Object.entries(book.best)
    .filter(([mode]) => mode !== 'academy')
    .map(([, best]) => best)
  const perfectTimes = cases.flatMap((best) =>
    best.fastestPerfectMs === undefined ? [] : [best.fastestPerfectMs],
  )
  const accuracy = Math.max(0, ...cases.map((best) => best.correct / best.rounds))
  return (
    <div className="ac-game-shell" data-practice="memory-heist">
      <div className="ac-game-shell__header">
        <strong>Memory Heist · Practice</strong>
        <button
          type="button"
          className="ac-btn ac-btn--ghost"
          onClick={academy ? () => setAcademy(false) : exit}
        >
          {academy ? 'All case files' : 'Exit'}
        </button>
      </div>
      <div className="ac-game-shell__stage" key={String(academy)}>
        <PracticeLobby
          gameId={MEMORY_HEIST_GAME_ID}
          title={academy ? 'Detective Academy' : 'Memory Heist'}
          description={
            academy
              ? 'Practice one clue at a time. Pick a skill to work on.'
              : 'Study each scene before the vault closes. How many details can you remember?'
          }
          footer={
            <>
              <PracticeFold compact icon="trophy" title="Detective record">
                <div className="heist-dossier">
                  <dl>
                    <div>
                      <dt>Best accuracy</dt>
                      <dd>{cases.length ? `${Math.round(accuracy * 100)}%` : '—'}</dd>
                    </div>
                    <div>
                      <dt>Fastest perfect case</dt>
                      <dd>{perfectTimes.length ? heistSeconds(Math.min(...perfectTimes)) : '—'}</dd>
                    </div>
                    <div>
                      <dt>Daily streak</dt>
                      <dd>{book.lastDaily >= day - 1 ? book.dailyStreak : 0} days</dd>
                    </div>
                    <div>
                      <dt>Best clue streak</dt>
                      <dd>{book.bestStreak || '—'}</dd>
                    </div>
                    <div>
                      <dt>Lessons passed</dt>
                      <dd>
                        {Object.keys(book.lessons).length} / {Object.keys(lessons).length}
                      </dd>
                    </div>
                  </dl>
                  <details>
                    <summary>Category accuracy</summary>
                    <dl>
                      {(Object.keys(categoryTitles) as MemoryHeistQuestionKind[]).map((kind) => (
                        <div key={kind}>
                          <dt>{categoryTitles[kind]}</dt>
                          <dd>
                            {book.categories[kind]
                              ? `${book.categories[kind]?.correct} / ${book.categories[kind]?.total}`
                              : '—'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                  <details>
                    <summary>Badges</summary>
                    <ul>
                      {heistBadges(book).map((badge) => (
                        <li key={badge.label}>
                          <strong>
                            {badge.label}
                            {badge.earned ? ' · Earned' : ''}
                          </strong>
                          <span>{badge.detail}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                  <details>
                    <summary>Recent cases</summary>
                    {book.history.length ? (
                      <ul>
                        {book.history.map((run) => (
                          <li key={run.id}>
                            <strong>{modes[run.mode].title}</strong>
                            <span>
                              {run.correct} / {run.rounds} correct · {heistSeconds(run.correctMs)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Your completed cases will appear here.</p>
                    )}
                  </details>
                </div>
              </PracticeFold>
              <PracticeInvite onClick={invite} />
            </>
          }
        >
          {academy
            ? (Object.keys(lessons) as HeistLesson[]).map((lesson) => (
                <PracticeChoice
                  key={lesson}
                  icon="clue"
                  title={lessons[lesson].title}
                  hint={lessons[lesson].hint}
                  meta={book.lessons[lesson] ? 'Passed' : undefined}
                  onClick={() => launch('academy', lesson)}
                />
              ))
            : (Object.keys(modes) as HeistMode[]).map((mode) => {
                const best = book.best[mode]
                const record = best ? `Best · ${best.correct} / ${best.rounds}` : undefined
                return (
                  <PracticeChoice
                    key={mode}
                    primary={mode === 'classic'}
                    icon={modes[mode].icon}
                    title={modes[mode].title}
                    hint={modes[mode].description}
                    meta={
                      mode === 'daily' && today
                        ? today.correct === undefined
                          ? 'First attempt used · replay available'
                          : `${today.correct} / ${today.rounds} recorded · replay available`
                        : record
                    }
                    onClick={() => (mode === 'academy' ? setAcademy(true) : launch(mode))}
                  />
                )
              })}
        </PracticeLobby>
      </div>
    </div>
  )
}

export default function MemoryHeistPractice({ identity, exit, invite }: PracticeOptions) {
  const prefix = progressPrefix(identity)
  const [session, setSession] = useState<Session | null>(null)
  const [result, setResult] = useState<PracticeResult | null>(null)
  const close = () => { setResult(null); setSession(null) }
  function launch(mode: HeistMode, lesson?: HeistLesson) {
    const day = mode === 'daily' ? heistDay() : undefined
    const seed = day === undefined ? freshSeed(readHeistProgress(prefix), mode, lesson) : heistDailySeed(day)
    setResult(null)
    setSession({ id: crypto.randomUUID(), mode, seed, day, lesson })
  }
  if (!session) return <CaseDesk prefix={prefix} exit={exit} invite={invite} launch={launch} />
  if (!result) return <PracticeRun key={session.id} session={session} prefix={prefix} close={close} finish={setResult} />
  const { run, rounds, recorded } = result
  const title = run.lesson ? run.correct ? 'Lesson passed' : 'Lesson complete'
    : run.mode === 'perfect' && run.correct < MEMORY_HEIST_ROUNDS ? 'Perfect streak ended' : 'Heist complete'
  return (
    <section className="heist-shell heist-result heist-practice-result">
      <header className="heist-header">
        <div className="heist-brand"><b>Memory Heist</b><span>{modes[run.mode].title}</span></div>
        <button type="button" className="heist-button" onClick={exit}>Back to hub</button>
      </header>
      <div className="heist-result-content">
        <h1>{title}</h1>
        <p>{run.correct} of {run.rounds} clues solved · Best streak {run.bestStreak}</p>
        {!recorded && <p>Daily replay. Your first attempt stays on record.</p>}
        <div className="heist-actions">
          <button type="button" className="heist-button heist-primary" onClick={() => launch(run.mode, run.lesson)}>{run.mode === 'daily' ? 'Replay daily case' : 'Play again'}</button>
          <button type="button" className="heist-button" onClick={close}>Case desk</button>
          {invite && <button type="button" className="heist-button" data-testid="practice-invite-friend-cta" onClick={invite}>Challenge a friend</button>}
        </div>
        {recorded && run.mode !== 'academy' && <ProgressReceipt gameId={MEMORY_HEIST_GAME_ID} />}
        <HeistCaseReview rounds={rounds} players={[{ name: 'You', correct: run.correct, correctMs: run.correctMs }]} total={run.rounds} regulationRounds={run.mode === 'endless' ? 0 : MEMORY_HEIST_ROUNDS} />
      </div>
    </section>
  )
}
