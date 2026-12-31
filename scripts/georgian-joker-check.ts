import assert from 'node:assert/strict'
import { advance, bid, bot, chooseTrump, legalBids, legalCards, newGame, play } from '../games/georgian-joker/rules'
import type { Card, Play, Row, State, Suit } from '../games/georgian-joker/rules'

let passed = 0
let failed = 0
function check(label: string, run: () => void) {
  try {
    run()
    console.log('PASS ' + label)
    passed++
  } catch (error) {
    console.error('FAIL ' + label, error)
    failed++
  }
}

const card = (suit: Suit, rank: number): Card => ({ suit, rank })
const spadeJoker = card('S', 0)
const clubJoker = card('C', 0)
const key = ({ suit, rank }: Card) => suit + rank
const fixture = newGame(9821, 'classic', false)
const trickState = (hands: Card[][], trump: Suit | null): State => ({
  ...fixture, phase: 'play', hands, trump, size: hands[0].length,
  bids: [1, 0, 0, 1],
})

function trickWith(plays: Play[], trump: Suit | null = 'H') {
  return plays.reduce((state, entry) => play(state, entry.card, entry.call, entry.suit),
    trickState(plays.map((entry) => [entry.card]), trump))
}

check('Classic schedule and deterministic 36-card distribution', () => {
  assert.deepEqual(fixture.schedule, [1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9, 8, 7, 6, 5, 4, 3, 2, 1, 9, 9, 9, 9])
  assert.equal(fixture.dealer, 3)
  assert.equal(fixture.turn, 0)
  assert.ok(fixture.indicator && !fixture.hands.flat().some((card) => card === fixture.indicator))
  const game = newGame(9821, 'nines', false)
  assert.deepEqual(newGame(9821, 'nines', false), game)
  assert.notDeepEqual(newGame(9822, 'nines', false).hands, game.hands)
  const dealt = game.hands.flat()
  assert.equal(new Set(dealt.map(key)).size, 36)
  assert.deepEqual(dealt.filter(({ rank }) => rank === 0).map(({ suit }) => suit).sort(), ['C', 'S'])
  assert.ok(game.hands[game.dealer].some((card) => card === game.indicator))
  assert.equal(game.trump, game.indicator?.rank === 0 ? null : game.indicator?.suit)
  assert.ok(game.hands.every((hand) => hand.length === 9))
  const jokerIndicator = Array.from({ length: 100 }, (_, i) => newGame(i, 'nines', false))
    .find(({ indicator }) => indicator?.rank === 0)
  assert.ok(jokerIndicator)
  assert.equal(jokerIndicator.trump, null)
})

check('Optional no-trump selection uses the first three dealt cards', () => {
  const choosing = newGame(9821, 'nines', true)
  assert.equal(choosing.phase, 'trump')
  assert.equal(choosing.indicator, null)
  assert.equal(choosing.turn, 0)
  assert.deepEqual(choosing.hands[0].slice(0, 3).map(key), ['D9', 'S10', 'D11'])
  const selected = chooseTrump(choosing, null)
  assert.equal(selected.phase, 'bid')
  assert.equal(selected.trump, null)
  assert.deepEqual(selected.hands, newGame(9821, 'nines', false).hands)
  assert.strictEqual(chooseTrump(choosing, 'bad' as Suit), choosing)
  assert.strictEqual(chooseTrump(selected, 'H'), selected)
  assert.strictEqual(bid(choosing, 1), choosing)
})

check('Last bidder cannot make the total equal the deal size', () => {
  const state = [2, 0, 1].reduce(bid, newGame(9821, 'quick', false))
  assert.equal(state.turn, state.dealer)
  assert.deepEqual(legalBids(state), [0, 1, 3, 4, 5])
  for (const invalid of [2, -1, 6, 1.5, NaN, Infinity]) assert.strictEqual(bid(state, invalid), state)
  const playing = bid(state, 0)
  assert.equal(playing.phase, 'play')
  assert.equal(playing.turn, 0)
  assert.deepEqual(state.bids, [2, 0, 1, -1])
})

check('Followers must match the suit, then trump, with the joker always legal', () => {
  const lead = card('D', 7)
  const follow = trickState([[lead], [card('D', 8), card('H', 8), spadeJoker], [card('H', 9), card('C', 9)], [card('S', 9)]], 'H')
  const following = play(follow, lead)
  assert.deepEqual(legalCards(following), [card('D', 8), spadeJoker])
  assert.strictEqual(play(following, card('H', 8)), following)
  assert.strictEqual(play(following, card('D', 9)), following)
  assert.strictEqual(play(following, card('D', 8), 'high'), following)
  const trumping = play(following, card('D', 8))
  assert.deepEqual(legalCards(trumping), [card('H', 9)])
  const discarding = play(trumping, card('H', 9))
  assert.deepEqual(legalCards(discarding), [card('S', 9)])
})

check('A high joker lead demands the highest of the named suit and a low lead permits any rank', () => {
  const state = trickState([[spadeJoker], [card('D', 7), card('D', 10), card('H', 14), clubJoker], [], []], 'H')
  assert.strictEqual(play(state, spadeJoker), state)
  assert.strictEqual(play(state, spadeJoker, 'high'), state)
  assert.strictEqual(play(state, spadeJoker, 'low', 'bad' as Suit), state)
  const high = play(state, spadeJoker, 'high', 'D')
  assert.deepEqual(legalCards(high), [card('D', 10), clubJoker])
  assert.strictEqual(play(high, clubJoker, 'high', 'D'), high)
  assert.deepEqual(legalCards(play(state, spadeJoker, 'low', 'D')), [card('D', 7), card('D', 10), clubJoker])
})

check('The second high joker beats the first and a high follower beats trump', () => {
  const state = trickWith([
    { seat: 0, card: spadeJoker, call: 'high', suit: 'D' },
    { seat: 1, card: card('H', 14) },
    { seat: 2, card: clubJoker, call: 'high' },
    { seat: 3, card: card('D', 14) },
  ])
  assert.equal(state.phase, 'trick')
  assert.equal(state.turn, 2)
  assert.deepEqual(state.won, [0, 0, 1, 0])
})

check('The second of two high followers wins an ordinary lead', () => {
  const state = trickWith([
    { seat: 0, card: card('D', 14) },
    { seat: 1, card: spadeJoker, call: 'high' },
    { seat: 2, card: card('H', 14) },
    { seat: 3, card: clubJoker, call: 'high' },
  ])
  assert.equal(state.phase, 'trick')
  assert.equal(state.turn, 3)
  assert.deepEqual(state.won, [0, 0, 0, 1])
})

check('Trump beats a high joker led in a different suit and the highest trump wins', () => {
  const state = trickWith([
    { seat: 0, card: spadeJoker, call: 'high', suit: 'D' },
    { seat: 1, card: card('H', 9) },
    { seat: 2, card: card('H', 10) },
    { seat: 3, card: card('D', 14) },
  ])
  assert.equal(state.phase, 'trick')
  assert.equal(state.turn, 2)
})

check('A high joker naming trump wins against ordinary trumps', () => {
  const state = trickWith([
    { seat: 0, card: spadeJoker, call: 'high', suit: 'H' },
    { seat: 1, card: card('H', 9) },
    { seat: 2, card: card('H', 14) },
    { seat: 3, card: card('D', 14) },
  ])
  assert.equal(state.turn, 0)
})

check('A low lead wins by default only when nobody follows, trumps or plays a high joker', () => {
  const plays: Play[] = [
    { seat: 0, card: spadeJoker, call: 'low', suit: 'D' },
    { seat: 1, card: card('S', 14) },
    { seat: 2, card: clubJoker, call: 'low' },
    { seat: 3, card: card('C', 14) },
  ]
  assert.equal(trickWith(plays, null).turn, 0)
  assert.equal(trickWith([plays[0], { seat: 1, card: card('D', 6) }, ...plays.slice(2)]).turn, 1)
  assert.equal(trickWith([...plays.slice(0, 3), { seat: 3, card: card('H', 6) }]).turn, 3)
  assert.equal(trickWith([plays[0], plays[1], { ...plays[2], call: 'high' }, plays[3]]).turn, 2)
})

check('Revealed trick keeps all cards, then the winner leads after advancing', () => {
  const hands = [[card('H', 9), card('D', 9)], [card('H', 7), card('D', 7)], [card('H', 10), card('D', 10)], [card('H', 8), card('D', 8)]]
  const initial = trickState(hands, 'D')
  const snapshot = structuredClone(initial)
  const complete = hands.reduce((state, hand) => play(state, hand[0]), initial)
  assert.deepEqual(initial, snapshot)
  assert.equal(complete.phase, 'trick')
  assert.equal(complete.trick.length, 4)
  assert.equal(complete.turn, 2)
  assert.deepEqual(complete.won, [0, 0, 1, 0])
  const playing = advance(complete)
  assert.equal(playing.phase, 'play')
  assert.equal(playing.turn, 2)
  assert.deepEqual(playing.trick, [])
  assert.equal(complete.trick.length, 4)
})

check('Scoring covers an exact pass, an exact all-tricks bid, an overbid and an underbid', () => {
  const end: State = { ...fixture, phase: 'trick', size: 4, hands: [[], [], [], []], bids: [0, 1, 2, 0], won: [0, 2, 1, 1] }
  const scored = advance(end)
  assert.equal(scored.phase, 'score')
  assert.deepEqual(scored.history[0].points, [50, 20, 10, 10])
  assert.deepEqual(scored.scores, [50, 20, 10, 10])
  assert.deepEqual(advance({ ...end, bids: [0, 4, 1, 0], won: [0, 4, 0, 0] }).scores, [50, 400, 0, 50])
  assert.deepEqual(advance({ ...end, bids: [0, 3, 2, 0], won: [0, 3, 1, 0] }).scores, [50, 200, 10, 50])
})

check('Classic set bonus uses the largest hand score for each exact bidder, isolated to that set', () => {
  const makeRow = (points: number[], bids = [1, 0, 4, 4]): Row => ({ size: 9, bids, won: [1, 0, 4, 4], points, bonus: [0, 0, 0, 0] })
  const history = [
    ...Array.from({ length: 8 }, () => makeRow([900, 900, 900, 900], [0, 1, 1, 1])),
    makeRow([100, 50, 250, 250]),
    { ...makeRow([200, 50, 30, 200], [3, 0, 4, 3]), won: [3, 0, 3, 3] },
    makeRow([100, 50, 250, 250]),
  ]
  const end: State = {
    ...fixture, phase: 'trick', size: 9, index: 11, history,
    hands: [[], [], [], []], bids: [2, 0, 1, 4], won: [2, 0, 3, 4],
  }
  const scored = advance(end)
  assert.deepEqual(scored.history[11].bonus, [200, 50, 0, 250])
  assert.deepEqual(scored.scores, [350, 100, 30, 500])
  const next = advance(scored)
  assert.equal(next.index, 12)
  assert.equal(next.dealer, 3)
  assert.equal(next.size, 8)
  assert.equal(history.length, 11)
})

check('Bots ignore concealed cards during trump selection, bidding and card play', () => {
  const picking = newGame(9821, 'nines', true)
  const changed = { ...picking, hands: picking.hands.map((hand, seat) => seat === picking.turn
    ? [...hand.slice(0, 3), ...picking.hands[1].slice(3)]
    : hand.slice().reverse()) }
  assert.equal(bot(picking).trump, bot(changed).trump)
  const sealed = (state: State) => ({
    ...state, seed: state.seed + 1,
    hands: state.hands.map((hand, seat) => seat === state.turn ? hand : []),
  })
  const bidding = chooseTrump(picking, 'S')
  assert.deepEqual(bot(bidding).bids, bot(sealed(bidding)).bids)
  const playing = [1, 1, 1, 1].reduce(bid, bidding)
  assert.deepEqual(bot(playing).trick, bot(sealed(playing)).trick)
})

for (const mode of ['classic', 'quick', 'nines'] as const) {
  check(`Complete ${mode} simulations preserve card, trick, turn and score totals`, () => {
    for (let seed = 0; seed < 12; seed++) {
      let state = newGame(seed, mode, seed % 2 === 0)
      let scoreCount = 0
      let steps = 0
      while (state.phase !== 'over') {
        assert.ok(++steps < 1200)
        const next = state.phase === 'trick' || state.phase === 'score' ? advance(state) : bot(state)
        assert.notStrictEqual(next, state)
        if (next.phase === 'trick') {
          assert.equal(next.trick.length, 4)
          assert.equal(new Set(next.trick.map(({ seat }) => seat)).size, 4)
          assert.equal(next.won[next.turn], state.won[next.turn] + 1)
        }
        if (next.phase === 'score') {
          assert.equal(next.history.length, ++scoreCount)
          assert.deepEqual(next.trick, [])
          assert.ok(next.hands.every((hand) => hand.length === 0))
          const row = next.history.at(-1)!
          assert.equal(row.won.reduce((sum, wins) => sum + wins, 0), next.size)
          assert.notEqual(row.bids.reduce((sum, offer) => sum + offer, 0), next.size)
        }
        state = next
      }
      assert.equal(state.history.length, mode === 'classic' ? 24 : 4)
      const totals = [0, 1, 2, 3].map((seat) => state.history.reduce(
        (sum, row) => sum + row.points[seat] + row.bonus[seat], 0))
      assert.deepEqual(state.scores, totals)
      assert.strictEqual(advance(state), state)
      assert.strictEqual(bot(state), state)
    }
  })
}

console.log(`Georgian Joker checks: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
