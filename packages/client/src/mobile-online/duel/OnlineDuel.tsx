import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { io, type Socket } from 'socket.io-client'
import {
  formatFriendMatchRulesSummary,
  getDefaultFriendMatchRules,
  type ClientToServerEvents,
  type GameModuleFactory,
  type MatchedPayload,
  type ServerToClientEvents,
} from '@derasarium/shared'
import GameArtwork from '../../components/GameArtwork'
import { getClientGamePlugin } from '../../games/registry'
import { API_URL } from '../../lib/api'
import { freeWaitingCount } from '../../matchmaking/lobbyState'
import { reduceQueueEvent } from '../../matchmaking/matchRouteState'
import { observeLobby, useLobbyCounts } from '../../matchmaking/useLobbyCounts'
import type { MatchSocketMode, QueueEndedNotice } from '../../matchmaking/useMatchSocket'
import { games, type Game } from '../../mobile/catalog'
import {
  canRetryDuel, casualGame, clearDuel, lookupInvite, lookupMatch, parseFriendCode, readDuel, storeDuel,
  type FriendInvite,
} from './requests'
import './duel.css'

type OnlineDuelProps = {
  blocked: boolean
  userId: string
  onBusy: (busy: boolean) => void
  onOffline: () => void
}

type Action =
  | { kind: 'queue' | 'createGuest'; game: Game }
  | { kind: 'preview'; code: string }
  | { kind: 'joinGuest'; invite: FriendInvite }
  | { kind: 'restore'; matchId: string }

type Ready = {
  kind: 'ready'
  game: Game
  mode: MatchSocketMode
  factory: GameModuleFactory
  Loader: typeof import('../../game-loader/MatchLoader').default
}

type View =
  | { kind: 'library'; message?: string }
  | { kind: 'loading'; action: Action }
  | { kind: 'preview'; invite: FriendInvite }
  | { kind: 'error'; message: string; retry?: Action }
  | Ready

async function prepareDuel(game: Game, mode: MatchSocketMode): Promise<Ready> {
  const plugin = getClientGamePlugin(game.id)
  if (!plugin?.manifest.modes.includes('casual')) throw new Error('This game is unavailable.')
  const [{ default: Loader }, { default: factory }] = await Promise.all([
    import('../../game-loader/MatchLoader'),
    plugin.loadModule(),
  ])
  return { kind: 'ready', game, mode, factory, Loader }
}

async function runAction(action: Action, signal: AbortSignal): Promise<View> {
  switch (action.kind) {
    case 'queue':
      return prepareDuel(action.game, { kind: 'queue', currency: 'COINS', stake: 0 })
    case 'createGuest':
      return prepareDuel(action.game, {
        kind: 'createGuest',
        stake: 0,
        rules: getDefaultFriendMatchRules(action.game.id),
      })
    case 'preview':
      return { kind: 'preview', invite: await lookupInvite(action.code, signal) }
    case 'joinGuest': {
      // Confirm against fresh server metadata, then send expectedStake so
      // the server also checks the stake when it consumes the invite.
      const invite = await lookupInvite(action.invite.code, signal)
      if (invite.game.id !== action.invite.game.id ||
          invite.host !== action.invite.host ||
          JSON.stringify(invite.rules) !== JSON.stringify(action.invite.rules)) {
        return { kind: 'preview', invite }
      }
      return prepareDuel(invite.game, {
        kind: 'joinGuest', code: invite.code, expectedStake: 0, rules: invite.rules,
      })
    }
    case 'restore': {
      const { game, match } = await lookupMatch(action.matchId, signal)
      return prepareDuel(game, {
        kind: 'match', matchId: match.matchId, stake: 0, initialTurnState: match.turnMatchState,
      })
    }
  }
}

export default function OnlineDuel(props: OnlineDuelProps) {
  return <Duel key={props.userId} {...props} />
}

function Duel({ userId, blocked, onBusy, onOffline }: OnlineDuelProps) {
  const [view, setView] = useState<View>(() => {
    const matchId = readDuel(userId)
    return matchId ? { kind: 'loading', action: { kind: 'restore', matchId } } : { kind: 'library' }
  })
  const [selected, setSelected] = useState<Game>()
  const [input, setInput] = useState('')
  const busy = !blocked && view.kind !== 'library'
  const notifyBusy = useRef(onBusy)
  notifyBusy.current = onBusy

  useLayoutEffect(() => { notifyBusy.current(busy) }, [busy])
  useLayoutEffect(() => () => notifyBusy.current(false), [])

  const begin = useCallback((action: Action) => setView({ kind: 'loading', action }), [])
  const returnToGames = useCallback(() => setView({ kind: 'library' }), [])
  const showLibraryMessage = useCallback((message: string) => setView({ kind: 'library', message }), [])

  useEffect(() => {
    if (blocked || view.kind !== 'loading') return
    const controller = new AbortController()
    const { action } = view
    void runAction(action, controller.signal).then(next => {
      if (controller.signal.aborted) return
      if (next.kind === 'ready') setSelected(next.game)
      setView(next)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      const retry = canRetryDuel(error)
      if (action.kind === 'restore' && !retry && readDuel(userId) === action.matchId) clearDuel(userId)
      const message = navigator.onLine
        ? error instanceof Error ? error.message : 'Could not contact matchmaking.'
        : 'You’re offline. Reconnect to play a live duel.'
      setView({ kind: 'error', message, retry: retry ? action : undefined })
    })
    return () => controller.abort()
  }, [blocked, userId, view])

  useEffect(() => {
    if (view.kind === 'library' || view.kind === 'ready') return
    function back(event: Event) {
      if (event.defaultPrevented) return
      event.preventDefault()
      returnToGames()
    }
    window.addEventListener('derasarium:back', back, true)
    return () => window.removeEventListener('derasarium:back', back, true)
  }, [view.kind, returnToGames])

  // Keep this account's selection and unfinished invite in memory. No entry
  // controls or automatic restore may run until the session is confirmed.
  if (blocked) return null
  if (view.kind === 'ready') {
    return <LiveMatch attempt={view} userId={userId} begin={begin} returnToGames={returnToGames}
      showLibraryMessage={showLibraryMessage} />
  }
  if (view.kind === 'loading') {
    const title = view.action.kind === 'restore' ? 'Checking your live match' :
      view.action.kind === 'preview' || view.action.kind === 'joinGuest' ? 'Checking friend invite' : 'Opening game'
    return <div className="mobile-duel__screen">
      <section className="mobile-duel__panel" aria-label={title}>
        <h2 role="status">{title}…</h2>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={returnToGames}>Cancel</button>
      </section>
    </div>
  }
  if (view.kind === 'error') {
    const { retry } = view
    return <div className="mobile-duel__screen">
      <section className="mobile-duel__panel">
        <h2>Could not open duel</h2>
        <p role="alert">{view.message}</p>
        {retry && <button type="button" className="ac-btn ac-btn--primary"
          onClick={() => begin(retry)}>Retry</button>}
        <button type="button" className="ac-btn ac-btn--ghost" onClick={returnToGames}>Back to live games</button>
        {!navigator.onLine && <button type="button" className="ac-btn ac-btn--secondary"
          onClick={onOffline}>Play offline</button>}
      </section>
    </div>
  }
  if (view.kind === 'preview') {
    const { invite } = view
    return <div className="mobile-duel__screen">
      <section className="mobile-duel__panel" aria-labelledby="mobile-duel-invite-title">
        <h2 id="mobile-duel-invite-title">{invite.game.title}</h2>
        <p>Friend invite from {invite.host}</p>
        {!invite.hostOnline && <p>Waiting for the host to reconnect.</p>}
        <ul className="mobile-duel__rules" aria-label="Match rules">
          <li className="mobile-duel__free">0 COINS</li>
          {formatFriendMatchRulesSummary(invite.game.id, invite.rules).map(rule => <li key={rule}>{rule}</li>)}
        </ul>
        <button type="button" className="ac-btn ac-btn--primary" data-duel-join
          onClick={() => begin({ kind: 'joinGuest', invite })}>Join free match</button>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={returnToGames}>Cancel</button>
      </section>
    </div>
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = parseFriendCode(input)
    if (code) begin({ kind: 'preview', code })
    else setView({ kind: 'library', message: 'Enter a Derasarium friend code or invite link.' })
  }

  return <DuelLibrary {...{ selected, setSelected, input, setInput, begin, preview, onOffline, userId }}
    message={view.message} />
}

type LibraryProps = {
  selected?: Game
  setSelected: (game: Game) => void
  input: string
  setInput: (input: string) => void
  preview: (event: FormEvent<HTMLFormElement>) => void
  begin: (action: Action) => void
  onOffline: () => void
  userId: string
  message?: string
}

function DuelLibrary({ selected, setSelected, input, setInput, preview, begin, onOffline, userId, message }: LibraryProps) {
  const { entries, loaded } = useLobbyCounts()
  const detail = useRef<HTMLHeadingElement>(null)
  const focusDetail = useRef(false)
  const hasSelection = Boolean(selected)
  const savedMatch = readDuel(userId)

  useEffect(() => {
    if (!hasSelection) return
    // A credential-free observer supplies the public queue entries without
    // claiming the authenticated player's live match controller.
    const observer: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL, {
      withCredentials: false, transports: ['polling'], auth: { observeOnly: true }, autoConnect: false,
    })
    const stop = observeLobby(observer)
    observer.connect()
    return () => {
      stop()
      observer.disconnect()
    }
  }, [hasSelection])

  useLayoutEffect(() => {
    if (!focusDetail.current) return
    focusDetail.current = false
    detail.current?.focus()
  }, [selected])

  const waiting = selected && loaded ? freeWaitingCount(entries, selected.id, userId) : undefined
  return <section className="mobile-duel" aria-labelledby="mobile-duel-title">
    <div className="mobile-duel__heading">
      <h2 id="mobile-duel-title">Live duels</h2>
      <p>Pick a game for a free 1v1 match.</p>
    </div>
    {message && <p className="mobile-duel__notice" role="status">{message}</p>}
    {savedMatch && <button type="button" className="ac-btn ac-btn--primary"
      onClick={() => begin({ kind: 'restore', matchId: savedMatch })}>Resume last match</button>}
    {selected && <section className="mobile-duel__selection" aria-labelledby="mobile-duel-selected">
      <div className="mobile-duel__selection-head">
        <h3 id="mobile-duel-selected" tabIndex={-1} ref={detail}>{selected.title}</h3>
        <span className="mobile-duel__free">0 COINS</span>
      </div>
      <p className="mobile-duel__waiting" role="status">
        {waiting === undefined ? 'Checking lobby…' : waiting === 1 ? '1 opponent waiting' : waiting + ' opponents waiting'}
      </p>
      <div className="mobile-duel__actions">
        <button type="button" className="ac-btn ac-btn--primary" data-duel-queue
          onClick={() => begin({ kind: 'queue', game: selected })}>Find opponent</button>
        <button type="button" className="ac-btn ac-btn--secondary" data-duel-create
          onClick={() => begin({ kind: 'createGuest', game: selected })}>Invite a friend</button>
      </div>
    </section>}
    <ul className="mobile-duel__grid" aria-label="Live games">
      {games.filter(game => casualGame(game.id)).map(game => <li key={game.id}>
        <button type="button" className="mobile-duel__game" data-duel-game={game.id}
          aria-pressed={selected?.id === game.id}
          onClick={() => {
            if (game.id === selected?.id) detail.current?.focus()
            else {
              focusDetail.current = true
              setSelected(game)
            }
          }}>
          <GameArtwork gameId={game.id} loading="lazy" sizes="(max-width: 480px) 46vw, 180px" />
          <span>{game.title}</span>
        </button>
      </li>)}
    </ul>
    <form className="mobile-duel__invite" onSubmit={preview}>
      <label htmlFor="mobile-duel-code">Friend code or invite link</label>
      <div className="mobile-duel__form-row">
        <input id="mobile-duel-code" type="text" value={input} onChange={event => setInput(event.target.value)}
          autoCapitalize="none" autoComplete="off" spellCheck={false} required maxLength={256} />
        <button type="submit" className="ac-btn ac-btn--secondary" data-duel-check>Check invite</button>
      </div>
    </form>
    <button type="button" className="ac-btn ac-btn--ghost mobile-duel__offline" onClick={onOffline}>Play offline</button>
  </section>
}

type LiveMatchProps = {
  attempt: Ready
  userId: string
  begin: (action: Action) => void
  returnToGames: () => void
  showLibraryMessage: (message: string) => void
}

function LiveMatch({ attempt, userId, begin, returnToGames, showLibraryMessage }: LiveMatchProps) {
  const root = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const confirm = useRef(false)
  const [live, setLive] = useState(attempt.mode.kind === 'match')
  const exitButton = () => root.current?.querySelector<HTMLButtonElement>('.ac-game-shell__exit-btn')

  const handleMatched = useCallback((match: MatchedPayload) => {
    const isFree = match.currency === 'COINS' && match.stake === 0
    const isVerifiedReplay = attempt.mode.kind === 'match' && attempt.mode.matchId === match.matchId &&
      match.currency === undefined && match.stake === undefined
    if (match.gameId !== attempt.game.id || (!isFree && !isVerifiedReplay)) {
      // Reconnect packets and rematches may omit stake. The participant
      // lookup must verify both the game and zero stake before we render.
      begin({ kind: 'restore', matchId: match.matchId })
      return
    }
    storeDuel(userId, match.matchId)
    setLive(true)
  }, [attempt, begin, userId])

  const handleResolved = useCallback(() => {
    clearDuel(userId)
    setLive(false)
  }, [userId])

  const handleExit = useCallback(() => {
    if (confirm.current) clearDuel(userId)
    returnToGames()
  }, [returnToGames, userId])

  const handleQueueEnded = useCallback((event: QueueEndedNotice) => {
    if (event.type === 'restoreMatch') {
      begin({ kind: 'restore', matchId: event.matchId })
      return
    }
    showLibraryMessage(reduceQueueEvent(event, null).message)
  }, [begin, showLibraryMessage])

  useEffect(() => {
    function back(event: Event) {
      if (event.defaultPrevented) return
      event.preventDefault()
      if (dialog.current?.open) dialog.current.close()
      else exitButton()?.click()
    }
    window.addEventListener('derasarium:back', back, true)
    return () => window.removeEventListener('derasarium:back', back, true)
  }, [])

  useEffect(() => {
    if (!live) {
      dialog.current?.close()
      return
    }
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [live])

  return <div ref={root} className="mobile-duel__match" onClickCapture={event => {
    if (!live || confirm.current || !(event.target instanceof Node) || !exitButton()?.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    dialog.current?.showModal()
  }}>
    <attempt.Loader gameId={attempt.game.id} gameTitle={attempt.game.title} createModule={attempt.factory}
      matchMode={attempt.mode} onMatched={handleMatched} onMatchResolved={handleResolved}
      onQueueEnded={handleQueueEnded} onExit={handleExit} onFindNewOpponent={returnToGames}
      onCreateInviteLink={id => {
        const game = casualGame(id)
        if (game) begin({ kind: 'createGuest', game })
      }} />
    <dialog ref={dialog} className="mobile-duel__dialog" aria-labelledby="mobile-duel-leave-title"
      onCancel={event => {
        event.preventDefault()
        dialog.current?.close()
      }}>
      <h2 id="mobile-duel-leave-title">Leave live match?</h2>
      <p>Your opponent may win if you leave now.</p>
      <div className="mobile-duel__actions">
        <button type="button" className="ac-btn ac-btn--primary" autoFocus
          onClick={() => dialog.current?.close()}>Keep playing</button>
        <button type="button" className="ac-btn ac-btn--ghost" onClick={() => {
          dialog.current?.close()
          confirm.current = true
          try {
            exitButton()?.click()
          } finally {
            confirm.current = false
          }
        }}>Leave match</button>
      </div>
    </dialog>
  </div>
}
