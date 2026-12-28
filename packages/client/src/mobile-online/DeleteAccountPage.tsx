import { useState } from 'react'
import { AuthProvider, useAuth } from '../auth/AuthContext'
import { returningFromSignIn } from '../auth/socialReturn'
import AuthModal from '../components/AuthModal'
import BrandLockup from '../components/BrandLockup'
import DeletionRequest, { DeletionDetails } from './DeletionRequest'
import { useSessionResume } from './useSessionResume'

function RequestPage() {
  const { user, loading, sessionUnavailable, clearError, logOut } = useAuth()
  const [login, setLogin] = useState(returningFromSignIn)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const { connected, checking, check } = useSessionResume(!loading && !busy && (!login || !!user || sessionUnavailable))
  const unavailable = !connected || sessionUnavailable
  const blocked = loading || checking || unavailable

  async function signOut() {
    setError(false)
    setBusy(true)
    try { await logOut() }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  return <main className="deletion-page">
    <a href="/" aria-label="Derasarium home"><BrandLockup size="lg" /></a>
    <section className="deletion-card">
      <h1>Delete your account</h1>
      {(loading || checking) ? <p role="status">Checking your session…</p> : unavailable && <>
        <p role="alert">{connected ? 'Can’t reach Derasarium. Check your connection and try again.' : 'You’re offline. Reconnect to check your session.'}</p>
        <button className="ac-btn ac-btn--secondary" disabled={!connected} onClick={() => void check()}>Try again</button>
      </>}
      {user ? <div hidden={blocked} inert={blocked}>
        <div className="deletion-user">
          <span>Signed in as <strong>{user.username}</strong></span>
          <button type="button" className="ac-btn ac-btn--ghost" onClick={() => void signOut()} disabled={busy || blocked}>Sign out</button>
        </div>
        {error && <p role="alert">Sign-out wasn’t confirmed. Please retry.</p>}
        {!busy && <DeletionRequest key={user.id} userId={user.id} username={user.username} blocked={blocked} />}
      </div> : !blocked && <>
        <DeletionDetails />
        <button className="ac-btn ac-btn--primary" data-deletion-login onClick={() => { clearError(); setLogin(true) }}>Sign in to continue</button>
        <p>You can submit a request here without installing the app. If you can’t sign in, use the password recovery option during sign-in.</p>
      </>}
    </section>
    <nav aria-label="Account help"><a href="/privacy">Privacy Policy</a><a href="/contact">Support</a></nav>
    {login && !user && !blocked && <AuthModal initialMode="login" onClose={() => setLogin(false)} />}
  </main>
}

export default function DeleteAccountPage() {
  return <AuthProvider mobileSession><RequestPage /></AuthProvider>
}
