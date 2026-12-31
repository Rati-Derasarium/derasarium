import { useEffect, useState } from 'react'
import { DEFAULT_COIN_ENTRY, type JokerFormat, type JokerView } from '@derasarium/shared'
import { jokerOnlinePath, jokerPath } from '../../lib/practiceCatalog'
import { NinesEntry, ReviewEntry } from './NinesEntry'
import { DisplayDeck, Face } from './Deck'
import Joker from './Joker'
import { useJokerTable } from './useJokerTable'
import './online.css'

const titles = { quick: 'Quick', classic: 'Classic', nines: 'Nines', tournament: 'Nines tournament' }
const modes = ['quick', 'classic', 'nines'] as const
const tabs = ['Matchmaking', 'Private table', 'Tournament'] as const
function destination() {
  const startHash = location.hash.slice(1)
  const invite = startHash.match(/^join\/([a-f0-9]{12})$/i)?.[1]?.toUpperCase()
  const initialTab =
    startHash === 'tournament' || startHash === 'coins' ? 2 : invite || startHash === 'private' ? 1 : 0
  return { tab: initialTab, code: invite ?? '' }
}

function Clock({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  return (
    <time className="gj-time" data-urgent={seconds <= 6} aria-label={seconds + ' seconds remaining'}>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </time>
  )
}

function Invite({ code }: { code: string }) {
  const [copy, setCopy] = useState('')
  const link = location.origin + jokerOnlinePath + '#join/' + code
  return (
    <div className="gj-invite">
      <small>Table code</small>
      <strong>{code}</strong>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link)
            setCopy('Link copied')
          } catch {
            setCopy('Select link')
          }
        }}
      >
        {copy || 'Copy invite link'}
      </button>
      {copy === 'Select link' && (
        <input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
      )}
    </div>
  )
}

function Waiting({
  view,
  until,
  cancel,
  locked,
}: {
  view: JokerView
  until: number
  cancel: () => void
  locked: boolean
}) {
  const present = view.players.filter((p) => p.connected).length
  return (
    <section className="gj-wait">
      <p className="gj-kicker">
        {view.code ? 'Private table' : 'Public table'} · {titles[view.format]}
      </p>
      {view.coins && (
        <p className="gj-pot">
          {view.coins.fee} Coin entry · {view.coins.fee * 4} Coins to the winner
        </p>
      )}
      <h1>
        {view.coins?.state === 'charging' ? 'Checking entries' : view.code ? 'Invite players' : 'Finding players'}
      </h1>
      <div className="gj-seats">
        {Array.from({ length: 4 }, (_, i) => {
          const person = view.players[i]
          return (
            <div key={i} data-filled={!!person}>
              <div>{person ? <Face /> : <span>+</span>}</div>
              <b title={person?.name}>{person ? (i === 0 ? 'You' : person.name) : 'Open'}</b>
              <small>{person ? (person.connected ? 'Ready' : 'Rejoining…') : 'Waiting'}</small>
            </div>
          )
        })}
      </div>
      <p role="status">{present} of 4 connected · Starts when all four are here</p>
      {view.code && view.coins?.state !== 'charging' && <Invite code={view.code} />}
      {view.coins?.state !== 'charging' && (
        <>
          {' '}
          <p className="gj-wait-clock">
            Table closes in <Clock until={until} />
          </p>
          <button className="gj-outline" disabled={locked} onClick={cancel}>
            {view.code ? 'Leave table' : 'Cancel search'}
          </button>
        </>
      )}
    </section>
  )
}

export default function OnlineJoker() {
  const { view, until, status, error, pending, send, reconnect, quote, setQuote } = useJokerTable()
  const [tab, setTab] = useState<number>(() => destination().tab)
  const [code, setCode] = useState(() => destination().code)
  useEffect(() => {
    if (view) {
      setCode('')
      return
    }
    const navigate = () => {
      const dest = destination()
      setTab(dest.tab)
      setPaid(location.hash === '#coins')
      setCode(dest.code)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [view])
  const [choice, choose] = useState<(typeof modes)[number]>('quick')
  const format: JokerFormat = tab === 2 ? 'tournament' : choice
  const [paid, setPaid] = useState(location.hash === '#coins')
  const paused = view?.rejoiningMs !== undefined
  const locked = paused || pending || status !== 'ready'
  const absent = view?.players.filter((p) => !p.forfeited && !p.connected).length ?? 0
  const message =
    status === 'offline'
      ? view?.game
        ? 'Connection lost. Reconnecting to your seat…'
        : 'Cannot reach the table.'
      : status === 'connecting'
        ? 'Connecting to the table…'
        : error
  const pauseMessage = paused
    ? 'Game paused · Waiting for ' + absent + (absent === 1 ? ' player' : ' players')
    : undefined
  const cancel = () => send('leave')
  const notice = message && (
    <div role="status" className="gj-notice">
      {message}
      {(status === 'offline' || error.includes('another connection') || error.includes('No reply')) && (
        <button onClick={reconnect}>Reconnect</button>
      )}
    </div>
  )
  if (view?.game)
    return (
      <div className="gj-live">
        <Joker
          key={view.id}
          live={{
            view,
            game: view.game,
            send,
            locked,
            pauseMessage,
            clock: status === 'ready' && view.game.phase !== 'over' && <Clock until={until} />,
          }}
          exit={cancel}
        />
        {notice}
      </div>
    )
  return (
    <div className="gj gj-network">
      {quote && (
        <ReviewEntry
          fee={quote.fee}
          close={() => setQuote(null)}
          locked={locked}
          confirm={() => {
            setQuote(null)
            send({ kind: 'join', code: quote.code, fee: quote.fee })
          }}
        />
      )}
      <header className="gj-bar">
        {!view && <a href="/#arena-games">‹ Library</a>}
        <span>{view && 'Georgian Joker'}</span>
        {!view && <a href={jokerPath}>Solo practice</a>}
      </header>
      {view ? (
        <Waiting view={view} until={until} cancel={cancel} locked={locked} />
      ) : (
        <section className="gj-lobby">
          <DisplayDeck />
          <div className="gj-intro">
            <p className="gj-kicker">Online · Four players</p>
            <h1>
              Georgian <i>Joker</i>
            </h1>
            <div className="gj-tabs" role="group" aria-label="Table type">
              {tabs.map((name, i) => (
                <button key={name} aria-pressed={tab === i} onClick={() => setTab(i)}>
                  {name}
                </button>
              ))}
            </div>
            {tab === 1 && code ? (
              <p className="gj-detail">Join with a code. The host chooses the format.</p>
            ) : tab === 2 ? (
              <>
                <div className="gj-stakes" role="group" aria-label="Tournament entry">
                  <button aria-pressed={!paid} onClick={() => setPaid(false)}>
                    Free
                  </button>
                  <button aria-pressed={paid} onClick={() => setPaid(true)}>
                    Coins
                  </button>
                </div>
                {paid ? (
                  <NinesEntry locked={locked} publicFee={DEFAULT_COIN_ENTRY} send={send} />
                ) : (
                  <div className="gj-cup">
                    <strong>Nines · Single-table tournament</strong>
                    <p>
                      Four hands of nine cards. The dealer’s last card sets trump. Highest total wins, tied leaders
                      share the title.
                    </p>
                    <small>Free entry · No Coin prize</small>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="gj-modes" role="group" aria-label="Format">
                  {modes.map((m) => (
                    <button key={m} aria-pressed={m === choice} onClick={() => choose(m)}>
                      {titles[m]}
                      <small>{m === 'classic' ? 24 : 4} hands</small>
                    </button>
                  ))}
                </div>
                <p className="gj-detail">
                  {choice === 'quick'
                    ? 'Five to eight cards per hand.'
                    : choice === 'nines'
                      ? 'Nine cards per hand. Dealer’s last card sets trump.'
                      : 'Four sets with one to nine cards per hand.'}
                </p>
              </>
            )}
            {tab === 2 && paid ? null : tab === 1 ? (
              <>
                <form
                  className="gj-code"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (code.length === 12 && !locked) send({ kind: 'join', code })
                  }}
                >
                  <input
                    aria-label="Table code"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Enter table code"
                    value={code}
                    onChange={(e) =>
                      setCode(
                        e.target.value
                          .toUpperCase()
                          .split('/')
                          .pop()!
                          .replace(/[^0-9A-F]/g, '')
                          .slice(0, 12),
                      )
                    }
                  />
                  <button className="gj-outline" disabled={locked || code.length !== 12}>
                    Join table
                  </button>
                </form>
                {code ? (
                  <button className="gj-outline gj-full" onClick={() => setCode('')}>
                    Clear code
                  </button>
                ) : (
                  <button className="gj-primary" disabled={locked} onClick={() => send({ kind: 'create', format })}>
                    Create private table
                  </button>
                )}
              </>
            ) : (
              <>
                <button className="gj-primary" disabled={locked} onClick={() => send({ kind: 'public', format })}>
                  {tab === 2 ? 'Enter Nines tournament' : 'Find a table'} <span>→</span>
                </button>
                {tab === 2 && (
                  <button
                    className="gj-outline gj-full"
                    disabled={locked}
                    onClick={() => send({ kind: 'create', format })}
                  >
                    Host private tournament
                  </button>
                )}
              </>
            )}
            <p className="gj-fine">
              30 seconds per turn. A computer plays missed turns. Three consecutive misses forfeit your seat.
            </p>
            {tab === 2 && (
              <a className="gj-resume" href="/history">
                Tournament history
              </a>
            )}
            <button className="gj-resume" disabled={locked} onClick={() => send({ kind: 'resume' })}>
              Resume my table
            </button>
          </div>
        </section>
      )}
      {notice}
    </div>
  )
}
