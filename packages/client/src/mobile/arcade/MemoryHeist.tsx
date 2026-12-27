import { clientPointToHeistCoords } from '@derasarium/games/memory-heist/constants'
import { MemoryHeistEngine } from '@derasarium/games/memory-heist/engine'
import { VIRTUAL_VIEWPORT, type MemoryHeistAnswerChoice } from '@derasarium/shared'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { ArcadeResult, Stats } from './common'
import { useFrame, type ArcadeRunProps } from './runtime'

type Artwork = { round: number; attempt: number; ready: boolean }

function snapshot(engine: MemoryHeistEngine) {
  return {
    phase: engine.phase,
    round: engine.roundIndex,
    variant: engine.sceneVariant,
    question: engine.activeQuestion,
    reveal: engine.activeReveal,
    seconds: Math.ceil(engine.remainingMs / 1000),
    correct: engine.correctCount,
    averageTime: engine.correctCount ? (engine.correctAnswerMs / engine.correctCount / 1000).toFixed(2) + 's' : '—',
    over: engine.gameOver,
  }
}

export default function MemoryHeist(props: ArcadeRunProps) {
  const { paused, seed } = props
  const [engine] = useState(() => {
    const game = new MemoryHeistEngine(seed)
    game.cleanStage = true
    game.revealPresentation = 'evidence'
    return game
  })
  const [state, setState] = useState(() => snapshot(engine))
  const [started, setStarted] = useState(false)
  const [artwork, setArtwork] = useState<Artwork>()
  const [attempt, setAttempt] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const last = useRef('')
  const previousArtwork = artwork?.round === state.round && artwork.attempt === attempt ? artwork : undefined
  const ready = previousArtwork?.ready === true
  const failed = previousArtwork?.ready === false
  const running = started && ready && !paused && !state.over
  const pin = state.question?.kind === 'diamond_location'
  const answering = running && state.phase === 'question'

  useEffect(() => {
    if (state.over) return
    let active = true
    void engine.loadPracticeArtwork(state.round).then(loaded => {
      if (active) {
        setArtwork({ ready: loaded, round: state.round, attempt })
        if (loaded) engine.preparePracticeExtras(state.round)
      }
    }).catch(() => {
      if (active) setArtwork({ ready: false, round: state.round, attempt })
    })
    return () => { active = false }
  }, [engine, state.round, state.over, attempt])

  const paint = useCallback(() => {
    const pen = canvas.current?.getContext('2d')
    if (pen) engine.render(pen)
  }, [engine])

  useLayoutEffect(() => {
    if (ready && started && !state.over) paint()
  }, [paint, ready, started, state.over])

  useFrame(running, (dt) => {
    if (engine.gameOver || engine.roundIndex !== previousArtwork?.round) return
    engine.update(dt)
    if (engine.phase === 'reveal') {
      const reveal = engine.activeReveal
      engine.revealVariant = reveal?.revealSceneAfter &&
        (reveal.evidence?.some(marker => marker.variant === 'after') || engine.remainingMs < engine.revealDurationMs / 2)
        ? 'after' : 'before'
    }
    if (engine.roundIndex === previousArtwork?.round) paint()
    const key = `${engine.phase}:${engine.roundIndex}:${engine.sceneVariant}:${Math.ceil(engine.remainingMs / 1000)}`
    if (key !== last.current) {
      last.current = key
      setState(snapshot(engine))
    }
  })

  function submit(answer: MemoryHeistAnswerChoice) {
    if (!answering) return
    engine.submitPracticeAnswer(answer)
    setState(snapshot(engine))
    paint()
  }

  function movePin(event: PointerEvent<HTMLCanvasElement>) {
    const point = clientPointToHeistCoords(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)
    if (!point) return
    engine.reticleX = point.x
    engine.reticleY = point.y
    paint()
  }

  if (state.over) {
    return (
      <ArcadeResult title="Case file complete"
        stats={ [['Correct', `${state.correct}/${engine.totalRounds}`], ['Avg. correct', state.averageTime]] } {...props}>
        <p>You solved {state.correct} of {engine.totalRounds} cases.</p>
      </ArcadeResult>
    )
  }

  const showingScene = started && ready
  const heading = !showingScene ? '' : state.phase === 'question' ? state.question?.prompt
    : state.phase === 'reveal' ? (state.reveal?.p1.correct ? 'Correct' : state.reveal?.p1.submitted ? 'Incorrect' : 'Time is up')
    : state.variant === 'before' ? 'Study the first scene' : state.variant === 'after' ? 'Look for what changed' : 'Study the scene'

  return (
    <div className="arcade-work arcade-work--heist">
      <Stats stats={ [['Case', `${state.round + 1}/${engine.totalRounds}`], ['Correct', state.correct], ['Time', showingScene ? `${state.seconds}s` : '—', showingScene && state.seconds <= 3]] } />
      {heading && <h2 className="arcade-heist-heading">{heading}</h2>}
      <div className="arcade-stage arcade-heist-stage" data-pin={answering && pin || undefined}>
        <canvas width={VIRTUAL_VIEWPORT.width} height={VIRTUAL_VIEWPORT.height}
          ref={canvas} aria-label={pin && answering ? 'Diamond blueprint' : 'Evidence scene'}
          aria-hidden={!showingScene || undefined} tabIndex={answering && pin ? 0 : undefined}
          onPointerDown={event => {
            if (!answering || !pin || !event.isPrimary || event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            movePin(event)
          }}
          onPointerMove={event => { if (answering && pin && event.currentTarget.hasPointerCapture(event.pointerId)) movePin(event) }}
          onKeyDown={event => {
            if (!answering || !pin) return
            const step = event.shiftKey ? 0.05 : 0.015
            if (event.key === 'ArrowLeft') engine.reticleX = Math.max(0, engine.reticleX - step)
            else if (event.key === 'ArrowRight') engine.reticleX = Math.min(1, engine.reticleX + step)
            else if (event.key === 'ArrowUp') engine.reticleY = Math.max(0, engine.reticleY - step)
            else if (event.key === 'ArrowDown') engine.reticleY = Math.min(1, engine.reticleY + step)
            else return
            event.preventDefault()
            paint()
          }} />
        {!showingScene && (
          <div className="arcade-stage-overlay">
            {failed ? (
              <>
                <p role="alert">The scene couldn’t load.</p>
                <button type="button" className="mobile-btn" disabled={paused} onClick={() => setAttempt(retry => retry + 1)}>Retry scene</button>
              </>
            ) : !ready ? <p role="status">Loading scene…</p> : (
              <button type="button" className="mobile-btn mobile-btn--primary" disabled={paused} onClick={() => setStarted(true)}>Start case file</button>
            )}
          </div>
        )}
      </div>
      <div className="arcade-controls">
        {!started && <p className="arcade-hint">Study each scene, then answer from memory.</p>}
        {showingScene && state.phase === 'observe' && (
          <p className="arcade-hint">{state.variant === 'single' ? 'The scene closes before the question appears.' : state.variant === 'before' ? 'Scene 1 of 2' : 'Scene 2 of 2'}</p>
        )}
        {showingScene && state.phase === 'question' && (
          pin ? (
            <>
              <p className="arcade-hint">Tap the blueprint where you remember the diamond.</p>
              <button type="button" className="mobile-btn mobile-btn--primary" disabled={!answering}
                onClick={() => submit({ kind: 'diamond', x: engine.reticleX, y: engine.reticleY })}>Confirm pin</button>
            </>
          ) : (
            <div className="arcade-heist-answers" role="group" aria-label="Answer choices">
              {state.question?.options?.map((option, index) => (
                <button key={option} type="button" data-heist-answer={index} className="mobile-btn"
                  disabled={!answering} onClick={() => submit({ kind: 'mcq', choiceIndex: index })}>{option}</button>
              ))}
            </div>
          )
        )}
        {showingScene && state.phase === 'reveal' && (
          <>
            <p className="arcade-hint">Evidence <strong>{state.reveal?.correctAnswerLabel}</strong></p>
            <button type="button" className="mobile-btn mobile-btn--primary" disabled={!running} onClick={() => {
              if (!running) return
              engine.skipReveal()
              setState(snapshot(engine))
            }}>{state.round + 1 === engine.totalRounds ? 'View result' : 'Next case'}</button>
          </>
        )}
      </div>
    </div>
  )
}
