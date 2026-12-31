import type { JokerGame, JokerMove, JokerView } from '@derasarium/shared'
import { useMemo, useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import {
  advance,
  bid,
  bot,
  chooseTrump,
  legalBids,
  legalCards,
  newGame,
  play,
  type Card,
  type State,
  type Suit,
} from '@derasarium/games/georgian-joker/rules'
import { DisplayDeck, Face } from './Deck'
import { fan, label, suits, symbols } from './cards'
import { remember, restore } from './save'
import './joker.css'

type Mode = Parameters<typeof newGame>[1]
type LiveTable = {
  view: JokerView
  game: JokerGame
  send: (move: JokerMove) => void
  locked: boolean
  pauseMessage?: string
  clock: ReactNode
}
type Props = {
  exit: () => void
  embedded?: boolean
  paused?: boolean
  sound?: boolean
  live?: LiveTable
  onlinePath?: string
}
type TableAction = {
  makeBid: (n: number) => void
  put: (card: Card, call?: 'high' | 'low', suit?: Suit) => void
  trump: (suit: Suit | null) => void
}
type Panel = 'Rules' | 'Scorecard' | 'Leave table' | 'Call your Joker'
const formats = {
  quick: ['Quick', '4 hands', 'Five cards to start. Add one each hand, up to eight.'],
  classic: ['Classic', '24 hands', 'One to eight, four nines, eight to one, then four nines.'],
  nines: ['Nines', '4 hands', 'Nine cards each. The deal rotates around the table.'],
}
const practicePlayers = ['You', 'Nino', 'Giorgi', 'Mariam']
const suitsList = Object.keys(suits) as Suit[]
const suitName = (s: Suit | null) => (s ? symbols[s] + ' ' + suits[s] : 'No trump')
const nextDeal = () => crypto.getRandomValues(new Uint32Array(1))[0]

function Sheet({ title, close, children }: { title: Panel; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="gj-sheet" aria-labelledby="gj-sheet-title" onCancel={close}>
      <header>
        <h2 id="gj-sheet-title">{title}</h2>
        <button onClick={close} aria-label="Close">
          ×
        </button>
      </header>
      {children}
    </dialog>
  )
}

function Rules() {
  return (
    <div className="gj-rules">
      <h3>Predict your tricks</h3>
      <p>
        Each player plays one card clockwise. Those four cards make a trick. Bid how many tricks you’ll win this hand.
        Zero means pass. The dealer bids last and can’t make the bids add up to the number of tricks.
      </p>
      <h3>Follow the lead</h3>
      <p>
        The player left of the dealer starts. Follow the first suit if you can. Otherwise play a trump if you have
        one, then any card. Aces are high. The highest trump wins, or the highest card of the led suit. The winner
        leads next.
      </p>
      <h3>Two Jokers</h3>
      <p>
        Jokers replace the black sixes and can be played at any time. A high Joker beats any earlier card. A low Joker
        ducks the trick.
      </p>
      <p>
        Lead a Joker and name a suit. High demands the highest card of that suit, low asks for any. You may still play
        another Joker. A trump beats a high lead calling a different suit. A low lead wins by default if no one
        follows, trumps or plays high.
      </p>
      <h3>Trump</h3>
      <p>
        Turn up the next card, or the dealer’s last card on nines. A Joker means no trump. With First three, the
        opening player chooses trump after seeing just three of their nine cards.
      </p>
      <h3>Scoring</h3>
      <p>
        Exact bid earns 50 plus 50 per trick. Bid and win every trick for 100 per trick instead. Miss and earn 10 per
        trick won. Hit every bid in a set to add your best score in that set again.
      </p>
      <p>
        Quick and Nines each count as one set. Classic has four sets ending after hands 8, 12, 20 and 24. Highest
        total wins. Equal leaders share the win.
      </p>
    </div>
  )
}

function Results({ s, players }: { s: State; players: string[] }) {
  const last = s.history.at(-1)
  return (
    <table className="gj-results">
      <thead>
        <tr>
          <th>Player</th>
          <th>Bid</th>
          <th>Won</th>
          <th>Hand</th>
          <th>Total</th>
        </tr>
      </thead>
      <tbody>
        {players.map((name, i) => (
          <tr key={i}>
            <th>{name}</th>
            <td>{last?.bids[i] ?? '–'}</td>
            <td>{last?.won[i] ?? '–'}</td>
            <td>
              {last ? '+' + last.points[i] : '–'}
              {last && last.bonus[i] > 0 && <small> +{last.bonus[i]} bonus</small>}
            </td>
            <td>{s.scores[i]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Ledger({ s, players }: { s: State; players: string[] }) {
  return (
    <>
      <p>Each hand shows tricks won / bid and points earned. A star marks a set bonus.</p>
      <table className="gj-results">
        <thead>
          <tr>
            <th>Hand</th>
            {players.map((n, i) => (
              <th key={i}>{n}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {s.history.map((r, i) => (
            <tr key={i}>
              <th>{i + 1}</th>
              {r.bids.map((b, j) => (
                <td key={j}>
                  {r.won[j]}/{b}
                  <small>
                    {r.points[j] + r.bonus[j]}
                    {r.bonus[j] ? ' ★' : ''}
                  </small>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            {s.scores.map((v, i) => (
              <td key={i}>{v}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </>
  )
}

function Seat({ s, i, live, players }: { s: State; i: number; live?: LiveTable; players: string[] }) {
  const count = live ? live.game.counts[i] : s.hands[i].length
  const member = live?.view.players[i]
  const active = s.turn === i
  return (
    <div className={'gj-seat gj-seat-' + i + (active ? ' gj-active' : '')}>
      {i > 0 && (
        <div className="gj-pocket">
          {Array.from({ length: count }, (_, j) => (
            <span key={j} style={fan(j, count, 5, 1)}>
              <Face />
            </span>
          ))}
        </div>
      )}
      <div className="gj-name">
        {i === s.dealer && (
          <span aria-label="Dealer" title="Dealer">
            D
          </span>
        )}
        <b title={players[i]}>{players[i]}</b> <em>{s.scores[i]}</em>
      </div>
      <div className="gj-bid">
        {member && (member.forfeited ? <strong>Forfeit</strong> : !member.connected && <strong>Offline</strong>)}
        {s.bids[i] < 0 ? (
          active ? (
            s.phase === 'trump' ? (
              'Choosing…'
            ) : (
              'Bidding…'
            )
          ) : (
            'No bid'
          )
        ) : (
          <>
            {s.won[i]} won · {s.bids[i]} bid
          </>
        )}
      </div>
    </div>
  )
}

function promptFor(s: State, players: string[]) {
  if (s.phase === 'trick') return players[s.turn] + (s.turn ? ' takes' : ' take') + ' the trick'
  if (s.turn)
    return (
      players[s.turn] +
      (s.phase === 'bid' ? ' is bidding…' : s.phase === 'trump' ? ' is choosing trump…' : ' is playing…')
    )
  if (s.phase === 'trump') return 'Choose trump from your first three cards'
  if (s.phase === 'bid') return 'How many tricks will you take?'
  const lead = s.trick[0]
  if (!lead) return 'Your lead · Play any card'
  const suit = lead.suit ?? lead.card.suit
  if (s.hands[0].some((c) => c.rank && c.suit === suit))
    return (lead.call === 'high' ? 'Play your highest in ' : 'Follow ') + suitName(suit)
  if (s.trump && s.hands[0].some((c) => c.rank && c.suit === s.trump)) return 'Play trump · ' + suitName(s.trump)
  return 'Play any card'
}

function Table({
  s,
  actions,
  call,
  live,
  players,
}: {
  s: State
  actions: TableAction
  call: (card: Card) => void
  live?: LiveTable
  players: string[]
}) {
  const hand = s.phase === 'trump' ? (s.turn === 0 ? s.hands[0].slice(0, 3) : []) : s.hands[0]
  const canPlay = !live?.locked && !s.turn && s.phase === 'play'
  const allowed = canPlay ? legalCards(s) : []
  const bids = legalBids(s)
  const trump = s.phase === 'trump' ? 'Choosing…' : suitName(s.trump)
  return (
    <section className="gj-table">
      <div className="gj-surface">
        <div className="gj-indicator">
          {s.indicator && (
            <div aria-label={'Turned ' + label(s.indicator)} role="img">
              <Face card={s.indicator} />
            </div>
          )}
          <span>
            Trump<strong>{trump}</strong>
          </span>
        </div>
        <div className="gj-deal">
          Hand {s.index + 1} / {s.schedule.length}
          <strong>
            {s.size} {s.size === 1 ? 'card' : 'cards'} each
          </strong>
        </div>
        {[1, 2, 3].map((i) => (
          <Seat key={i} i={i} s={s} live={live} players={players} />
        ))}
        <div className="gj-center">
          {!s.trick.length && <div className="gj-stamp">✥</div>}
          {s.trick.map(({ seat, card, call, suit }) => (
            <div
              key={seat}
              className={'gj-play gj-play-' + seat + (s.phase === 'trick' && s.turn === seat ? ' gj-won' : '')}
              role="img"
              aria-label={[players[seat], label(card), call, suit && suits[suit]].filter(Boolean).join(' ')}
            >
              <Face card={card} />
              {call && (
                <b>
                  {call}
                  {suit && ' ' + symbols[suit]}
                </b>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="gj-controls">
        <div role="status" className="gj-prompt">
          {live?.pauseMessage ?? promptFor(s, players)}
        </div>
        {s.phase === 'bid' && !s.turn && (
          <>
            <div className="gj-options">
              {Array.from({ length: s.size + 1 }, (_, i) => (
                <button
                  key={i}
                  disabled={live?.locked || !bids.includes(i)}
                  onClick={() => actions.makeBid(i)}
                  aria-label={i ? 'Bid ' + i : 'Pass · Bid 0'}
                >
                  {i || 'Pass'}
                </button>
              ))}
            </div>
            {bids.length === s.size && <small>The last bid can’t make the total {s.size}.</small>}
          </>
        )}
        {s.phase === 'trump' && !s.turn && (
          <div className="gj-options">
            {suitsList.map((suit) => (
              <button key={suit} aria-label={suits[suit]} onClick={() => actions.trump(suit)}>
                {symbols[suit]}
              </button>
            ))}
            <button onClick={() => actions.trump(null)}>None</button>
          </div>
        )}
      </div>
      <div className="gj-hand" style={{ '--n': Math.max(1, hand.length) } as CSSProperties}>
        {hand.map((c, i) => (
          <button
            className={canPlay && !allowed.includes(c) ? 'gj-muted' : ''}
            key={label(c)}
            onPointerMove={(e) => {
              if (e.pointerType !== 'mouse' || !canPlay || !allowed.includes(c)) return
              const box = e.currentTarget.getBoundingClientRect()
              const t = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
              e.currentTarget.style.setProperty('--glint', String(12 + 75 * t) + '%')
              e.currentTarget.style.setProperty('--tilt', String(8 * t - 4) + 'deg')
            }}
            aria-label={label(c)}
            disabled={!allowed.includes(c)}
            style={fan(i, hand.length, Math.min(7, 26 / hand.length), 0.78)}
            onClick={() => (c.rank ? actions.put(c) : call(c))}
          >
            <Face card={c} />
          </button>
        ))}
      </div>
      <Seat s={s} i={0} live={live} players={players} />
    </section>
  )
}

// A short filtered noise burst for the sound of cardstock brushing felt.
function brush(ctx: AudioContext) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.11), ctx.sampleRate)
  const wave = buf.getChannelData(0)
  for (let i = 0; i < wave.length; i++) wave[i] = (Math.random() - 0.5) * 0.13 * (1 - i / wave.length) ** 3
  const source = ctx.createBufferSource(),
    filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = 1300 + Math.random() * 650
  source.buffer = buf
  source.connect(filter).connect(ctx.destination)
  source.start()
}

export default function Joker({ exit, embedded = false, paused = false, sound = true, live, onlinePath }: Props) {
  const [saved, setSaved] = useState(() => (live ? undefined : restore()))
  const [mode, setMode] = useState<Mode>(saved?.record.mode ?? 'quick')
  const [choose, setChoose] = useState(saved?.record.choose ?? false)
  const [practice, setState] = useState<State | null>(null)
  const game = live?.game
  // Only the viewer's hand participates in local input hints. No remote cards or deal seed cross the wire.
  const s = useMemo<State | null>(
    () => (game ? { ...game, seed: 0, hands: [game.hand, [], [], []] } : practice),
    [game, practice],
  )
  const players = live ? live.view.players.map((p, i) => (i === 0 ? 'You' : p.name)) : practicePlayers
  const [panel, setPanel] = useState<Panel | null>(null)
  const [joker, setJoker] = useState<Card>()
  const [high, setHigh] = useState(true)
  const [audio, setAudio] = useState(true)
  const [hidden, setHidden] = useState(document.hidden)
  const ctx = useRef<AudioContext | null>(null)
  const on = audio && sound
  function unlock() {
    if (!sound || !window.AudioContext) return
    ctx.current ??= new AudioContext()
    if (ctx.current.state === 'suspended') void ctx.current.resume()
  }
  useEffect(() => {
    const visibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      void ctx.current?.close()
    }
  }, [])
  function act(next: State) {
    setPanel(null)
    const record = remember(next, mode, saved?.record, s)
    setSaved(next.phase === 'over' ? undefined : { record, state: next })
    setState(next)
  }
  function deal() {
    unlock()
    act(newGame(nextDeal(), mode, choose))
  }
  useEffect(() => {
    if (live || !s || panel || paused || hidden) return
    if (s.phase !== 'trick' && !(s.turn && ['trump', 'bid', 'play'].includes(s.phase))) return
    const timer = setTimeout(
      () => setState(s.phase === 'trick' ? advance(s) : bot(s)),
      s.phase === 'trick' ? 1650 : 620,
    )
    return () => clearTimeout(timer)
  }, [live, s, panel, paused, hidden])
  useEffect(() => {
    if (on && ctx.current && s && (s.trick.length || s.bids.every((b) => b < 0))) brush(ctx.current)
  }, [s, on])
  const close = () => setPanel(null)
  const done = s?.phase === 'over'
  const actions: TableAction = {
    makeBid(amount) {
      if (live) live.send({ id: live.view.id, revision: live.view.revision, kind: 'bid', amount })
      else if (s) act(bid(s, amount))
    },
    put(card, call, suit) {
      close()
      if (live) live.send({ id: live.view.id, revision: live.view.revision, kind: 'play', card, call, suit })
      else if (s) act(play(s, card, call, suit))
    },
    trump(suit) {
      if (!live && s) act(chooseTrump(s, suit))
    },
  }
  useEffect(() => {
    if (
      live &&
      panel === 'Call your Joker' &&
      (game?.phase !== 'play' || game.turn !== 0 || !game.hand.some((c) => c.rank === 0 && c.suit === joker?.suit))
    )
      setPanel(null)
  }, [game, live, panel, joker])
  const lead = live
    ? live.view.winners.map((i) => players[i])
    : (s?.scores.map((v, i) => (v === Math.max(...s.scores) ? players[i] : '')).filter(Boolean) ?? [])
  return (
    <div
      className={'gj' + (embedded ? ' gj-embedded' : '')}
      onPointerDown={live && on ? unlock : undefined}
      data-phase={s?.phase ?? 'menu'}
    >
      <header className="gj-bar">
        <button onClick={() => (s && !(live && done) ? setPanel('Leave table') : exit())}>
          ‹ {live ? (done ? 'Lobby' : 'Leave') : s ? 'Menu' : 'Library'}
        </button>
        {onlinePath && !s && (
          <a className="gj-switch" href={onlinePath}>
            Play online
          </a>
        )}
        <span>{s && (live?.view.format === 'tournament' ? 'Nines tournament' : 'Georgian Joker')}</span>
        {live?.clock}
        {s && <button onClick={() => setPanel('Scorecard')}>Scores</button>}
        <button onClick={() => setPanel('Rules')}>Rules</button>
        {!embedded && (
          <button
            aria-label="Card sounds"
            aria-pressed={audio}
            onClick={() => {
              if (!audio) unlock()
              setAudio(!audio)
            }}
          >
            Sound {audio ? 'on' : 'off'}
          </button>
        )}
      </header>
      {!s ? (
        <section className="gj-lobby">
          <DisplayDeck />
          <div className="gj-intro">
            <p className="gj-kicker">Four seats · Solo practice</p>
            <h1>
              Georgian <i>Joker</i>
            </h1>
            <p>Read the table. Bid exactly how many tricks you’ll win against three computer players.</p>
            <div role="group" aria-label="Game length" className="gj-modes">
              {(Object.keys(formats) as Mode[]).map((k) => (
                <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>
                  {formats[k][0]}
                  <small>{formats[k][1]}</small>
                </button>
              ))}
            </div>
            <p className="gj-detail">{formats[mode][2]}</p>
            {mode !== 'quick' && (
              <label className="gj-choice">
                Trump on nines
                <select value={choose ? 'first' : 'last'} onChange={(e) => setChoose(e.target.value === 'first')}>
                  <option value="last">Dealer’s last card</option>
                  <option value="first">First three</option>
                </select>
              </label>
            )}
            {saved && (
              <button
                className="gj-primary"
                onClick={() => {
                  unlock()
                  setChoose(saved.record.choose)
                  setMode(saved.record.mode)
                  setState(saved.state)
                }}
              >
                Resume {formats[saved.record.mode][0]} · Hand {saved.state.index + 1}
              </button>
            )}
            <button className={saved ? 'gj-replace' : 'gj-primary'} onClick={deal}>
              {saved ? 'Replace with new game' : 'Deal cards'} <span>→</span>
            </button>
          </div>
        </section>
      ) : done || s.phase === 'score' ? (
        <section className="gj-summary">
          <p className="gj-kicker">
            {done
              ? live?.view.format === 'tournament'
                ? 'Nines tournament · Final'
                : 'Final score'
              : 'Hand ' + (s.index + 1) + ' of ' + s.schedule.length}
          </p>
          <h2>
            {done
              ? lead.length > 1
                ? live?.view.coins
                  ? 'Tied for first'
                  : 'Shared win'
                : lead[0] + ((live ? live.view.winners[0] === 0 : lead[0] === 'You') ? ' win' : ' wins')
              : s.won[0] === s.bids[0]
                ? 'Exact bid'
                : 'Hand complete'}
          </h2>
          {done && live?.view.coins && (
            <p className="gj-pot" role="status">
              {live.view.coins.state === 'settled'
                ? (live.view.winners[0] === 0 ? 'You received ' : lead[0] + ' received ') +
                  live.view.coins.fee * 4 +
                  ' Coins'
                : live.view.coins.state === 'refunded'
                  ? 'Entry fees returned to all four players.'
                  : 'Confirming tournament result…'}{' '}
              <a href="/history">History</a>
            </p>
          )}
          {done && lead.length > 1 && <p>{lead.join(' · ')}</p>}
          <Results s={s} players={players.map((n, i) => (live?.view.players[i].forfeited ? n + ' (out)' : n))} />
          {live ? (
            done ? (
              <button className="gj-primary" onClick={exit}>
                Back to lobby
              </button>
            ) : (
              <p>{live.pauseMessage ?? 'Next deal or final scores in a moment.'}</p>
            )
          ) : (
            <>
              <button className="gj-primary" onClick={() => (done ? deal() : act(advance(s)))}>
                {done ? 'Play again' : s.index + 1 === s.schedule.length ? 'Final scores' : 'Next hand'}
              </button>
              {done && <button onClick={() => setState(null)}>Practice menu</button>}
            </>
          )}
        </section>
      ) : (
        <Table
          key={s.index}
          s={s}
          actions={actions}
          live={live}
          players={players}
          call={(c) => {
            setJoker(c)
            setHigh(true)
            setPanel('Call your Joker')
          }}
        />
      )}
      {panel && (
        <Sheet title={panel} close={close}>
          {live && !done && <p>Live table · The turn clock keeps running.</p>}
          {panel === 'Rules' && <Rules />}
          {panel === 'Scorecard' && s && <Ledger s={s} players={players} />}
          {panel === 'Leave table' && (
            <>
              <p>
                {live
                  ? live.view.coins
                    ? 'Leaving forfeits your chance to win the Coin prize. A computer will finish your cards.'
                    : 'Leaving forfeits your seat. A computer will finish your cards and you cannot win.'
                  : 'Return to the practice menu? You can resume this table here until you start another game or close the session.'}
              </p>
              <button className="gj-primary" onClick={close}>
                Stay at the table
              </button>
              <button
                onClick={() => {
                  close()
                  if (live) {
                    exit()
                    return
                  }
                  if (s && saved) setSaved({ ...saved, state: s })
                  setState(null)
                }}
              >
                Leave table
              </button>
            </>
          )}
          {panel === 'Call your Joker' && s && joker && (
            <>
              <p>
                {s.trick.length
                  ? 'High wins this trick unless a later Joker calls high. Low lets it pass.'
                  : 'High forces the highest card of the suit. Low asks for any card of the suit.'}
              </p>
              <div className="gj-options">
                {(['high', 'low'] as const).map((c) => (
                  <button key={c} aria-pressed={high === (c === 'high')} onClick={() => setHigh(c === 'high')}>
                    {c === 'high' ? 'High' : 'Low'}
                  </button>
                ))}
              </div>
              {!s.trick.length ? (
                <>
                  <p>Choose the suit to lead</p>
                  <div className="gj-options">
                    {suitsList.map((suit) => (
                      <button
                        key={suit}
                        aria-label={suits[suit]}
                        onClick={() => actions.put(joker, high ? 'high' : 'low', suit)}
                      >
                        {symbols[suit]}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <button className="gj-primary" onClick={() => actions.put(joker, high ? 'high' : 'low')}>
                  Play {high ? 'high' : 'low'}
                </button>
              )}
            </>
          )}
        </Sheet>
      )}
    </div>
  )
}
