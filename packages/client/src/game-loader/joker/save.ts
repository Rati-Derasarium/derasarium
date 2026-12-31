import {
  advance,
  bid,
  bot,
  chooseTrump,
  newGame,
  play,
  type State,
  type Suit,
} from '@derasarium/games/georgian-joker/rules'

type Mode = Parameters<typeof newGame>[1]
type Choice = number | Suit | null | { slot: number; call?: 'high' | 'low'; suit?: Suit }
type RecordOfPlay = { mode: Mode; seed: number; choose: boolean; choices: Choice[] }
const key = 'derasarium.joker.practice.v1'

// Rebuild a saved table through the same validators as live practice.
// Only the seed and human decisions survive a reload, never hands or scores.
export function remember(s: State, mode: Mode, previous?: RecordOfPlay, from?: State | null) {
  const record: RecordOfPlay = { mode, seed: s.seed, choose: s.choose, choices: [] }
  if (from && previous && from.phase !== 'over') {
    record.choices = previous.choices.slice()
    if (from.phase === 'trump') record.choices.push(s.trump)
    if (from.phase === 'bid') record.choices.push(s.bids[0])
    if (from.phase === 'play') {
      const p = s.trick.at(-1)!
      record.choices.push({ slot: from.hands[0].indexOf(p.card), call: p.call, suit: p.suit })
    }
    if (from.phase === 'score') record.choices.push(-1)
  }
  try {
    if (s.phase === 'over') sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify(record))
  } catch {
    /* Storage may be blocked. Keep the in-memory game. */
  }
  return record
}

export function restore() {
  try {
    const record: RecordOfPlay = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (
      !record ||
      !['classic', 'quick', 'nines'].includes(record.mode) ||
      !Number.isSafeInteger(record.seed) ||
      typeof record.choose !== 'boolean' ||
      !Array.isArray(record.choices) ||
      record.choices.length > 200
    )
      return
    let s = newGame(record.seed, record.mode, record.choose)
    for (const choice of record.choices) {
      while (s.phase === 'trick' || (s.turn && s.phase !== 'score' && s.phase !== 'over')) {
        s = s.phase === 'trick' ? advance(s) : bot(s)
      }
      const before = s
      if (s.phase === 'trump' && (choice === null || typeof choice === 'string')) {
        s = chooseTrump(s, typeof choice === 'string' ? choice : null)
      }
      else if (s.phase === 'bid' && typeof choice === 'number') s = bid(s, choice)
      else if (s.phase === 'score' && choice === -1) s = advance(s)
      else if (
        s.phase === 'play' &&
        choice &&
        typeof choice === 'object' &&
        Number.isInteger(choice.slot) &&
        s.hands[0][choice.slot]
      ) {
        s = play(s, s.hands[0][choice.slot], choice.call, choice.suit)
      }
      if (s === before || s.phase === 'over') return
    }
    return { record, state: s }
  } catch {
    return
  }
}
