import { mulberry32 } from '@derasarium/shared'

export type Suit = 'S' | 'H' | 'D' | 'C'
export type Card = { suit: Suit, rank: number }
type Call = 'high' | 'low'
export type Play = { seat: number, card: Card, call?: Call, suit?: Suit }
export type Row = { size: number, bids: number[], won: number[], points: number[], bonus: number[] }
export type State = {
  hands: Card[][]
  dealer: number
  turn: number
  phase: 'trump' | 'bid' | 'play' | 'trick' | 'score' | 'over'
  trump: Suit | null
  indicator: Card | null
  bids: number[]
  won: number[]
  trick: Play[]
  history: Row[]
  scores: number[]
  size: number
  index: number
  schedule: number[]
  seed: number
  choose: boolean
}

type Mode = 'classic' | 'quick' | 'nines'
type RandomIndex = (maxExclusive: number) => number
const suits: readonly Suit[] = ['S', 'H', 'D', 'C']
const schedules: Record<Mode, readonly number[]> = {
  classic: [1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9, 8, 7, 6, 5, 4, 3, 2, 1, 9, 9, 9, 9],
  quick: [5, 6, 7, 8],
  nines: [9, 9, 9, 9],
}
const seats = [0, 1, 2, 3]
const zeros = () => seats.map(() => 0)
const nextSeat = (seat: number) => (seat + 1) % seats.length
const isJoker = (card: Card) => card.rank === 0
const sameCard = (a: Card, b: Card) => a.suit === b.suit && a.rank === b.rank
const orderedHand = (hand: Card[]) => hand.slice().sort(
  (a, b) => suits.indexOf(a.suit) - suits.indexOf(b.suit) || b.rank - a.rank,
)

function deal(seed: number, schedule: number[], index: number, choose: boolean, history: Row[], scores: number[], randomIndex?: RandomIndex): State {
  const size = schedule[index]
  const dealer = (index + 3) % seats.length
  const turn = nextSeat(dealer)
  const seededRandom = mulberry32(seed ^ Math.imul(index + 1, 0x9e3779b1))
  const drawIndex = randomIndex ?? ((limit: number) => Math.floor(seededRandom() * limit))
  const deck = suits.flatMap((suit) => Array.from({ length: 9 }, (_, i) => ({
    suit,
    rank: i === 0 && (suit === 'C' || suit === 'S') ? 0 : i + 6,
  })))
  for (let index = deck.length - 1; index > 0; index--) {
    const swap = drawIndex(index + 1)
    const card = deck[index]
    deck[index] = deck[swap]
    deck[swap] = card
  }

  const hands: Card[][] = seats.map(() => [])
  for (let i = 0; i < size * seats.length; i++) {
    hands[(turn + i) % seats.length].push(deck[i])
  }
  const choosing = size === 9 && choose
  const indicator = choosing ? null : deck[Math.min(size * seats.length, deck.length - 1)]
  return {
    hands: choosing ? hands : hands.map(orderedHand),
    dealer, turn,
    phase: choosing ? 'trump' : 'bid',
    trump: indicator && !isJoker(indicator) ? indicator.suit : null,
    indicator,
    bids: seats.map(() => -1),
    won: zeros(),
    trick: [],
    history, scores, size, index, schedule, seed, choose,
  }
}

export function newGame(seed: number, mode: Mode, choose: boolean, randomIndex?: RandomIndex): State {
  return deal(seed, [...schedules[mode]], 0, choose, [], zeros(), randomIndex)
}

export function chooseTrump(state: State, suit: Suit | null): State {
  if (state.phase !== 'trump' || (suit !== null && !suits.includes(suit))) return state
  return { ...state, phase: 'bid', trump: suit, hands: state.hands.map(orderedHand) }
}

export function legalBids(state: State): number[] {
  if (state.phase !== 'bid') return []
  const forbidden = state.turn === state.dealer
    ? state.size - state.bids.reduce((total, bid) => total + Math.max(0, bid), 0)
    : -1
  return Array.from({ length: state.size + 1 }, (_, bid) => bid).filter((bid) => bid !== forbidden)
}

export function bid(state: State, amount: number): State {
  if (!legalBids(state).includes(amount)) return state
  const bids = state.bids.map((bid, seat) => seat === state.turn ? amount : bid)
  const complete = state.turn === state.dealer
  return { ...state, bids, phase: complete ? 'play' : 'bid', turn: nextSeat(state.turn) }
}

function ledSuit(lead: Play): Suit {
  return lead.suit ?? lead.card.suit
}

export function legalCards(state: State): Card[] {
  if (state.phase !== 'play') return []
  const hand = state.hands[state.turn]
  const lead = state.trick[0]
  if (!lead) return hand.slice()
  const jokers = hand.filter(isJoker)
  const followers = hand.filter((card) => !isJoker(card) && card.suit === ledSuit(lead))
  if (followers.length > 0) {
    if (lead.call !== 'high') return [...followers, ...jokers]
    const highest = Math.max(...followers.map(({ rank }) => rank))
    return [...followers.filter(({ rank }) => rank === highest), ...jokers]
  }
  const trumps = hand.filter((card) => !isJoker(card) && card.suit === state.trump)
  return trumps.length > 0 ? [...trumps, ...jokers] : hand.slice()
}

function trickWinner(trick: Play[], trump: Suit | null): Play {
  const lead = trick[0]
  const suit = ledSuit(lead)
  const highFollower = trick.slice(1).reverse().find((play) => play.call === 'high')
  if (highFollower) return highFollower
  const strongest = (suit: Suit | null) => trick.reduce<Play | undefined>((best, play) => {
    const { card } = play
    if (isJoker(card) || card.suit !== suit) return best
    return !best || card.rank > best.card.rank ? play : best
  }, undefined)
  const highestTrump = strongest(trump)
  // An ordinary trump can beat a high joker only on a non-trump lead.
  if (lead.call === 'high') return suit !== trump && highestTrump ? highestTrump : lead
  return highestTrump ?? strongest(suit) ?? lead
}

export function play(state: State, card: Card, call?: Call, suit?: Suit): State {
  const held = legalCards(state).find((candidate) => sameCard(candidate, card))
  if (!held) return state
  const joker = isJoker(held)
  const leads = state.trick.length === 0
  if (joker) {
    if (call !== 'high' && call !== 'low') return state
    if (leads ? suit === undefined || !suits.includes(suit) : suit !== undefined) return state
  } else if (call !== undefined || suit !== undefined) return state

  const entry: Play = { seat: state.turn, card: held }
  if (call !== undefined) entry.call = call
  if (suit !== undefined) entry.suit = suit
  const trick = [...state.trick, entry]
  const hands = state.hands.map((hand, seat) => seat === state.turn ? hand.filter((card) => card !== held) : hand)
  if (trick.length < seats.length) return { ...state, hands, trick, turn: nextSeat(state.turn) }

  const winner = trickWinner(trick, state.trump).seat
  const won = state.won.map((count, seat) => count + Number(seat === winner))
  return { ...state, hands, trick, won, turn: winner, phase: 'trick' }
}

function scoreHand(state: State): State {
  const points = state.won.map((won, seat) => {
    if (won !== state.bids[seat]) return won * 10
    return won === state.size ? won * 100 : (won + 1) * 50
  })
  const row: Row = { size: state.size, won: state.won, bids: state.bids, points, bonus: zeros() }
  const history = [...state.history, row]
  const end = state.index + 1
  const setEnds = state.schedule.length === schedules.classic.length ? [8, 12, 20, 24] : [state.schedule.length]
  const setIndex = setEnds.indexOf(end)
  if (setIndex !== -1) {
    const set = history.slice(setEnds[setIndex - 1] ?? 0)
    row.bonus = seats.map((seat) => set.every((hand) => hand.bids[seat] === hand.won[seat])
      ? Math.max(...set.map((hand) => hand.points[seat]))
      : 0,
    )
  }
  const scores = state.scores.map((total, seat) => total + points[seat] + row.bonus[seat])
  return { ...state, phase: 'score', trick: [], history, scores }
}

export function advance(state: State, randomIndex?: RandomIndex): State {
  if (state.phase === 'trick') {
    return state.hands[state.turn].length === 0 ? scoreHand(state) : { ...state, phase: 'play', trick: [] }
  }
  if (state.phase !== 'score') return state
  const index = state.index + 1
  return index === state.schedule.length
    ? { ...state, phase: 'over' }
    : deal(state.seed, state.schedule, index, state.choose, state.history, state.scores, randomIndex)
}

function best<T>(choices: T[], value: (choice: T) => number): T {
  return choices.reduce((winner, choice) => value(choice) > value(winner) ? choice : winner)
}

function bidEstimate(state: State, hand: Card[]): number {
  const ordinary = hand.filter((card) => !isJoker(card))
  const estimate = ordinary.reduce((total, card) => {
    const high = (card.rank - 6) / 8
    if (card.suit !== state.trump) return total + high ** 5 * (state.trump === null ? 0.92 : 0.72)
    return total + 0.33 + high ** 2 * 0.57
  }, 0)
  return estimate + (hand.length - ordinary.length) * 0.91
}

function chooseForBot(state: State, visible: Card[]): State {
  const suit = best([null, ...suits], (suit) => {
    if (suit === null) return 0
    const matching = visible.filter((card) => !isJoker(card) && card.suit === suit)
    return matching.reduce((score, card) => score + (card.rank - 11) / 5, 0) + 0.8 * Math.max(0, matching.length - 1)
  })
  return chooseTrump(state, suit)
}

function botPlay(state: State, hand: Card[]): State {
  const need = state.bids[state.turn] - state.won[state.turn]
  const wantsWin = need > 0
  const lead = state.trick.length === 0
  const finalPlay = state.trick.length === seats.length - 1
  const options = legalCards(state).flatMap<Play>((card) => {
    const entry = { card, seat: state.turn }
    if (!isJoker(card)) return [entry]
    return (['high', 'low'] as const).flatMap((call) => lead
      ? suits.map((suit) => ({ ...entry, call, suit }))
      : [{ ...entry, call }],
    )
  })
  const choice = best(options, (entry) => {
    const { card, call, suit } = entry
    const winning = trickWinner([...state.trick, entry], state.trump) === entry
    const cover = hand.filter((held) => !isJoker(held) && held.suit === suit).length
    const power = isJoker(card) ? 1 : (card.rank - 6) / 8
    const trump = card.suit === state.trump && !isJoker(card)
    let chance = 0
    if (winning) {
      if (finalPlay) chance = 1
      else if (call === 'high') chance = lead && suit !== state.trump && state.trump !== null ? 0.73 : 0.95
      else if (call === 'low') chance = cover > 0 ? 0.09 : 0.22
      else chance = 0.16 + 0.62 * power ** 2 + (trump ? 0.16 : 0)
    }
    const cost = isJoker(card) ? 0.29 : (power + Number(trump)) * 0.07
    if (wantsWin) {
      const urgency = need >= hand.length ? 1.4 : 1
      return urgency * chance - cost
    }
    return (1 - chance) + (isJoker(card) ? -cost : cost)
  })
  return play(state, choice.card, choice.call, choice.suit)
}

export function bot(state: State): State {
  if (state.phase === 'trump') return chooseForBot(state, state.hands[state.turn].slice(0, 3))
  if (state.phase === 'bid') {
    const target = bidEstimate(state, state.hands[state.turn])
    return bid(state, best(legalBids(state), (amount) => -Math.abs(amount - target)))
  }
  if (state.phase === 'play') return botPlay(state, state.hands[state.turn])
  return state
}
