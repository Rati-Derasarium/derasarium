import { useState } from 'react'
import { AuthProvider, useAuth } from '../auth/AuthContext'
import { returningFromSignIn } from '../auth/socialReturn'
import AuthModal from '../components/AuthModal'
import BrandLockup from '../components/BrandLockup'
import DeletionRequest, { DeletionDetails } from './DeletionRequest'

function RequestPage() {
  const { user, loading, sessionUnavailable, clearError, logOut } = useAuth()
  const [login, setLogin] = useState(returningFromSignIn)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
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
      {loading ? <p role="status">Checking your session…</p> : sessionUnavailable ? <>
        <p role="alert">Can’t reach Derasarium. Check your connection and try again.</p>
        <button className="ac-btn ac-btn--secondary" onClick={() => location.reload()}>Try again</button>
      </> : user ? <>
        <div className="deletion-user">
          <span>Signed in as <strong>{user.username}</strong></span>
          <button type="button" className="ac-btn ac-btn--ghost" onClick={() => void signOut()} disabled={busy}>Sign out</button>
        </div>
        {error && <p role="alert">Sign-out wasn’t confirmed. Please retry.</p>}
        {!busy && <DeletionRequest key={user.id} userId={user.id} username={user.username} />}
      </> : <>
        <DeletionDetails />
        <button className="ac-btn ac-btn--primary" data-deletion-login onClick={() => { clearError(); setLogin(true) }}>Sign in to continue</button>
        <p>You can submit a request here without installing the app. If you can’t sign in, use the password recovery option during sign-in.</p>
      </>}
    </section>
    <nav aria-label="Account help"><a href="/privacy">Privacy Policy</a><a href="/contact">Support</a></nav>
    {login && !user && <AuthModal initialMode="login" onClose={() => setLogin(false)} />}
  </main>
}

export default function DeleteAccountPage() {
  return <AuthProvider mobileSession><RequestPage /></AuthProvider>
}
