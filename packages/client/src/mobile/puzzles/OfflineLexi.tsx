import { useState } from 'react'
import { LEXIDUEL_MAX_GUESSES, LEXIDUEL_WORD_LENGTH, type LexiDuelGuessRow } from '@derasarium/shared'
import { LexiDuelBoard } from '../../game-loader/LexiDuelBoard'
import { clues, dictionary, letterScore, words } from './wordRules'
import './puzzles.css'

export type PuzzleProps = {
  paused: boolean
  seed: number
  onFinish: () => void
  onLibrary: () => void
  onReplay: () => void
}

export default function OfflineLexi({ paused, seed, onFinish, onReplay, onLibrary }: PuzzleProps) {
  const answer = words[seed % words.length]
  const [rows, setRows] = useState<LexiDuelGuessRow[]>([])
  const [rejected, setRejected] = useState(0)
  const solved = rows.at(-1)?.guess === answer
  const ended = solved || rows.length >= LEXIDUEL_MAX_GUESSES
  function submit(guess: string) {
    if (paused || ended) return
    if (!dictionary.has(guess)) {
      setRejected(value => value + 1)
      return
    }
    setRejected(0)
    setRows([...rows, { guess, feedback: clues(answer, guess), submittedAtMs: Math.round(performance.now()) }])
    if (guess === answer || rows.length + 1 === LEXIDUEL_MAX_GUESSES) onFinish()
  }
  return (
    <section className="local-lexi">
      <LexiDuelBoard guesses={rows} wordLength={LEXIDUEL_WORD_LENGTH} maxGuesses={LEXIDUEL_MAX_GUESSES}
        status={solved ? 'solved' : ended ? 'exhausted' : 'playing'} solveTimeMs={null} yourLabel="You"
        yourLetterScore={letterScore(rows)} inputLocked={paused} modeLabel="Free practice" ended={ended}
        errorNotice={rejected ? 'Word not in the offline dictionary' : null} errorNonce={rejected}
        solutionWord={ended ? answer : undefined} onSubmitGuess={submit} />
      {ended && <div className="local-lexi__actions">
        <button className="mobile-btn mobile-btn--primary" onClick={onReplay}>New word</button>
        <button className="mobile-btn" onClick={onLibrary}>Back to games</button>
      </div>}
    </section>
  )
}
