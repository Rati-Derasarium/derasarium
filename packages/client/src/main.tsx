import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import './styles/tokens.css'
import './index.css'
import './styles/arcade.css'
import './styles/identity.css'
import './styles/player-surfaces.css'
import './game-loader/neon-snake.css'
import './game-loader/prism-drop.css'
import './game-loader/memory-heist.css'
import './i18n'
import { DeleteAccountPage, OnlinePlayer, supportsOnlinePlayer } from './mobile-online/route'
import { API_URL } from './lib/api'
import { staffRedirect } from './lib/staffRedirect'
import { gameRegistryWarning } from './lib/localGameRegistry'
import { CLIENT_GAME_PLUGINS } from './games/registry'
import { lazy, Suspense } from 'react'
import { Joker } from './game-loader/joker/route'
import { OnlineJoker } from './game-loader/joker/onlineRoute'
import { jokerOnlinePath, jokerPath } from './lib/practiceCatalog'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'

const host = location.hostname
const staffHost = ['admin-staging.derasarium.com', 'admin.derasarium.com'].includes(host)
const staffPath = /^\/admin(?:\/|$)/i.test(location.pathname)
const local = ['localhost', '127.0.0.1'].includes(host)
const mobileOnline = location.pathname === '/mobile/online'
const deleting = location.pathname === '/delete-account'
const onlineJoker = location.pathname === jokerOnlinePath
const jokerTable = onlineJoker || location.pathname === jokerPath

const CommandCenter = lazy(() => import('./admin/AdminConsolePage'))
const redirect = staffRedirect(location)
if (redirect) location.replace(redirect)
if (jokerTable) {
  document.title = 'Georgian Joker · Derasarium'
  document.querySelector('meta[name="robots"]')?.setAttribute('content', 'noindex, nofollow, noarchive')
}
if (mobileOnline || deleting) {
  document.title = deleting ? 'Delete account · Derasarium' : 'Play online · Derasarium'
  document.querySelector('meta[name="robots"]')?.setAttribute('content', 'noindex, nofollow, noarchive')
}
if (staffHost || staffPath) {
  document.title = 'Derasarium Command Center'
  document.querySelector('meta[name="robots"]')?.setAttribute('content','noindex, nofollow, noarchive')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {staffHost || (local && staffPath)
        ? <Suspense fallback={<p role="status">Opening Command Center…</p>}><CommandCenter /></Suspense>
        : staffPath ? <p>Use the dedicated Command Center address.</p>
        : mobileOnline || deleting ? supportsOnlinePlayer(location, API_URL)
          ? <Suspense fallback={<p role="status">Opening online play…</p>}>{deleting ? <DeleteAccountPage /> : <OnlinePlayer />}</Suspense>
          : <p>Online mobile play is unavailable here.</p>
        : jokerTable ? <Suspense fallback={<p role="status">Opening table…</p>}>{onlineJoker ? <OnlineJoker/> : <Joker onlinePath={jokerOnlinePath} exit={() => location.assign('/#arena-games')} />}</Suspense>
        : <App />}
    </ErrorBoundary>
  </StrictMode>,
)

if (!jokerTable && import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
  // Never block practice or make a diagnostic request to a hosted API.
  const health = new URL(API_URL + '/health', window.location.origin)
  if (['localhost', '127.0.0.1'].includes(health.hostname)) {
    void fetch(health, { cache: 'no-store', credentials: 'omit' })
      .then(response => response.json())
      .then(payload => {
        const warning = gameRegistryWarning(Object.keys(CLIENT_GAME_PLUGINS), payload?.gameIds)
        if (warning) console.warn(warning)
      })
      .catch(() => console.warn('Local API unavailable. Start it and refresh to check game compatibility.'))
  }
}
