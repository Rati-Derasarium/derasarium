import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AuthProvider, useAuth } from '../auth/AuthContext'
import { returningFromSignIn } from '../auth/socialReturn'
import AuthModal from '../components/AuthModal'
import BrandLockup from '../components/BrandLockup'
import CompetitionCatalog from '../components/CompetitionCatalog'
import { CompetitionDialog } from '../components/CompetitionUI'
import { ChevronRightIcon, CoinIcon, TrophyIcon, UserIcon, UsersIcon } from '../components/icons'
import { ProgressProvider } from '../components/ProgressActivity'
import { POLICIES } from '../legal/policyData'
import { shelfKey } from '../lib/arcadeShelf'
import { games } from '../mobile/catalog'
import type { OnlineTab } from '../mobile/MobilePlayer'
import OnlineDuel, { clearDuel } from './duel'
import DeletionRequest from './DeletionRequest'
import { useSessionResume } from './useSessionResume'
import './online.css'

const destinations = [
  ['play', 'Duels', UsersIcon],
  ['tournaments', 'Tournaments', TrophyIcon],
  ['account', 'Account', UserIcon],
] as const

function selectedTab(): OnlineTab {
  const tab = new URLSearchParams(location.search).get('tab')
  return tab === 'account' || tab === 'tournaments' ? tab : 'play'
}

function practice() {
  location.replace('/mobile/play')
}

function Account({ onSigningOut, blocked, check }: { onSigningOut: (value: boolean) => void; blocked: boolean; check: () => Promise<void> }) {
  const { user, logOut, resendVerification } = useAuth()
  const [action, setAction] = useState<string>()
  const [notice, setNotice] = useState('')
  const [deleting, setDeleting] = useState(false)
  if (!user) return null

  async function run(name: string, task: () => Promise<string>) {
    if (name === 'logout') onSigningOut(true)
    setAction(name)
    setNotice('')
    try { setNotice(await task()) }
    catch {
      setNotice(name === 'logout'
        ? 'Sign-out wasn’t confirmed. Check your connection and try again.'
        : 'Couldn’t complete that request. Try again.')
    } finally {
      setAction(undefined)
      if (name === 'logout') onSigningOut(false)
    }
  }

  return <section className="online-panel" aria-busy={Boolean(action)}>
    <UserIcon size={32} />
    <h1>{user.username}</h1>
    <p>{user.isEmailVerified ? 'Email verified' : 'Email not verified'}</p>
    <dl className="online-stats">
      <div><dt>Coins</dt><dd>{user.balances.coins.toLocaleString('en-US')}</dd></div>
      <div><dt>Played</dt><dd>{user.gamesPlayed}</dd></div>
      <div><dt>Wins</dt><dd>{user.gamesWon}</dd></div>
    </dl>
    {notice && <p role="status">{notice}</p>}
    {!user.isEmailVerified && user.email &&
      <button className="ac-btn ac-btn--primary" disabled={!!action} onClick={() => void run('verify', () => resendVerification())}>Resend verification email</button>}
    <button className="ac-btn ac-btn--secondary" disabled={!!action} onClick={() => void check()}>Refresh account</button>
    <button className="ac-btn ac-btn--ghost" data-online-logout disabled={!!action} onClick={() => void run('logout', async () => {
      await logOut()
      clearDuel(user.id)
      return ''
    })}>{action === 'logout' ? 'Signing out…' : 'Sign out'}</button>
    <nav className="online-account-links" aria-label="Account settings">
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      <a href="/contact">Support</a>
      <button type="button" data-delete-account disabled={!!action} onClick={() => setDeleting(true)}>Delete account</button>
    </nav>
    {deleting && <CompetitionDialog title="Delete account" onClose={() => setDeleting(false)}>
      <DeletionRequest key={user.id} userId={user.id} username={user.username} blocked={blocked} />
    </CompetitionDialog>}
  </section>
}

function Tournaments({ busy, blocked, onBusy }: { busy: boolean; blocked: boolean; onBusy: (value: boolean) => void }) {
  const [selectedGame, selectGame] = useState('')
  return <section className="online-cups" aria-label="Coin tournaments">
    {!busy && <div className="online-cups-intro">
      <h1>Tournaments</h1>
      <p>Choose a bracket. Review the coin entry and prizes before joining.</p>
      <a href="/rules">Competition rules</a>
      <select aria-label="Tournament game" value={selectedGame} onChange={e => selectGame(e.target.value)}>
        <option value="">All games</option>
        {games.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
      </select>
    </div>}
    {!blocked && <CompetitionCatalog currency="COINS" mobile={{ selectedGame, onBusy }} />}
  </section>
}

function Player() {
  const { user, loading, sessionUnavailable, clearError } = useAuth()
  const [tab, select] = useState(selectedTab)
  const [auth, showAuth] = useState<'login' | 'signup' | undefined>(() => returningFromSignIn() ? 'login' : undefined)
  const [policy, showPolicy] = useState<string>()
  const [signingOut, setSigningOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const privateContent = useRef<HTMLDivElement>(null)
  const suspendedDialogs = useRef<HTMLDialogElement[]>([])
  const playing = busy && Boolean(user)
  const { connected, checking, check } = useSessionResume(!loading && !playing && (!auth || sessionUnavailable) && !signingOut)
  const unavailable = !playing && (!connected || sessionUnavailable)
  const blocked = !playing && (loading || checking || unavailable)
  const doc = policy && POLICIES[policy]

  useLayoutEffect(() => {
    if (!user) setBusy(false)
  }, [user])

  useLayoutEffect(() => {
    if (blocked) {
      // A native modal escapes its ancestor's inert state while in the top layer.
      suspendedDialogs.current = Array.from(privateContent.current?.querySelectorAll<HTMLDialogElement>('dialog[open]') ?? [])
      suspendedDialogs.current.forEach(dialog => dialog.close())
    } else {
      suspendedDialogs.current.forEach(dialog => { if (dialog.isConnected) dialog.showModal() })
      suspendedDialogs.current = []
    }
  }, [blocked])

  useEffect(() => {
    const policyLink = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest('a') : null
      if (!anchor || anchor.origin !== location.origin) return
      const slug = anchor.pathname.slice(1)
      if (!Object.hasOwn(POLICIES, slug)) return
      event.preventDefault()
      event.stopPropagation()
      showPolicy(slug)
    }
    document.addEventListener('click', policyLink, true)
    return () => document.removeEventListener('click', policyLink, true)
  }, [])

  useEffect(() => {
    const back = (e: Event) => {
      // Window listeners can run in registration order. The mounted duel handles
      // Back itself, including its own confirmation dialog.
      if (e.defaultPrevented || (playing && tab === 'play')) return
      // A policy reader may be above a pending tournament entry.
      const dialog = document.activeElement?.closest('dialog[open]') ??
        Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      if (dialog) {
        e.preventDefault()
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      } else if (auth) {
        e.preventDefault()
        showAuth(undefined)
      } else if (playing || signingOut) {
        // The game owns cancel, forfeit and reconnect. Never navigate out underneath it.
        e.preventDefault()
      }
    }
    window.addEventListener('derasarium:back', back)
    return () => window.removeEventListener('derasarium:back', back)
  }, [auth, playing, tab, signingOut])

  useLayoutEffect(() => { window.scrollTo(0, 0) }, [tab, playing, user?.id])

  useEffect(() => {
    if (!playing) return
    if (!history.state?.match) history.pushState({ match: true }, '', location.href)
    const hold = () => {
      history.pushState({ match: true }, '', location.href)
      window.dispatchEvent(new Event('derasarium:back', { cancelable: true }))
    }
    window.addEventListener('popstate', hold)
    return () => window.removeEventListener('popstate', hold)
  }, [playing])

  async function navigate(next: OnlineTab) {
    if (playing || blocked || tab === next) return
    history.replaceState(history.state, '', '/mobile/online?tab=' + next)
    if (user && connected) await check()
    select(next)
  }

  return <div className="online-player" data-online-tab={tab} data-playing={playing}>
    {!playing && <header className="online-header">
      <div className="online-bar">
        <button type="button" className="online-back" disabled={signingOut} onClick={practice}><ChevronRightIcon size={16} />Practice</button>
        {user && !blocked
          ? <span className="online-coins"><CoinIcon size={18} />{user.balances.coins.toLocaleString('en-US')} coins</span>
          : <BrandLockup size="md" />}
      </div>
      <nav aria-label="Play online">
        {destinations.map(([id, label, Icon]) =>
          <button key={id} type="button" disabled={signingOut || blocked} data-online-nav={id} aria-pressed={id === tab} onClick={() => void navigate(id)}>
            <Icon size={18} />{label}
          </button>)}
      </nav>
    </header>}
    <main className="online-main">
      {!blocked && !playing && tab!=='account' && <a className="ac-btn ac-btn--secondary" href={'/play/georgian-joker'+(tab==='tournaments'?'#coins':'')}>
        {tab==='tournaments'?'Georgian Joker · Nines tournaments':'Georgian Joker · Four players'}
      </a>}
      {(loading || checking) ? <p role="status">Checking your session…</p> : unavailable && <section className="online-panel" role="alert">
        <h1>{connected ? 'Can’t reach Derasarium' : 'You’re offline'}</h1>
        <p>Check your connection or keep playing in practice.</p>
        <button className="ac-btn ac-btn--primary" disabled={!connected} onClick={() => void check()}>Try again</button>
        <button className="ac-btn ac-btn--secondary" onClick={practice}>Play offline</button>
      </section>}
      {!user && !blocked && <section className="online-panel online-welcome">
        {tab === 'tournaments' ? <TrophyIcon size={34} /> : tab === 'play' ? <UsersIcon size={34} /> : <UserIcon size={34} />}
        <h1>{tab === 'account' ? 'Your account' : tab === 'play' ? 'Live duels' : 'Coin tournaments'}</h1>
        <p>{tab === 'account' ? 'Use your Derasarium account to see your coins, games and wins.'
          : tab === 'play' ? 'Find an opponent or play a friend. All 15 games are free to duel.'
          : 'Sign in to enter a bracket and compete for coins.'}</p>
        <button className="ac-btn ac-btn--primary" data-online-login onClick={() => { clearError(); showAuth('login') }}>Sign in</button>
        <button className="ac-btn ac-btn--secondary" data-online-signup onClick={() => { clearError(); showAuth('signup') }}>Create account</button>
        <p className="online-legal"><a href="/terms">Terms</a><a href="/privacy">Privacy</a></p>
      </section>}
      {user && <ProgressProvider key={user.id} identity={shelfKey(user.id)}>
        <div ref={privateContent} hidden={blocked} inert={blocked}>
          {tab === 'account' ? <Account onSigningOut={setSigningOut} blocked={blocked} check={check} />
            : tab === 'tournaments' ? <Tournaments busy={playing} blocked={blocked} onBusy={setBusy} />
              : <OnlineDuel userId={user.id} blocked={blocked} onBusy={setBusy} onOffline={practice} />}
        </div>
      </ProgressProvider>}
    </main>
    {auth && !user && !blocked && <AuthModal initialMode={auth} onClose={() => showAuth(undefined)} />}
    {doc && !blocked && <CompetitionDialog title={doc.title} onClose={() => showPolicy(undefined)}>
      <article className="online-policy">
        <p>{doc.statusText}</p><p>{doc.summary}</p>
        {doc.sections.map(section => <section key={section.id}>
          <h3>{section.heading}</h3>
          {section.content.map((line, index) => <p key={index}>{line}</p>)}
          {section.note && <p>{section.note}</p>}
        </section>)}
      </article>
    </CompetitionDialog>}
  </div>
}

export default function MobileOnline() {
  return <AuthProvider mobileSession><Player /></AuthProvider>
}
