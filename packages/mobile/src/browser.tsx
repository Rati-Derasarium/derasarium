import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import '../../client/src/styles/tokens.css'
import '../../client/src/index.css'
import '../../client/src/styles/arcade.css'
import '../../client/src/styles/identity.css'
import MobilePlayer, { type OnlineTab } from '../../client/src/mobile/MobilePlayer'

type OfflineState = 'preparing' | 'ready' | 'failed' | 'unsupported'

declare global {
  interface Window {
    // The home-screen build includes register.js as a separate module.
    derasariumOffline?: { state: OfflineState; retry: () => void }
  }
}

// The staging website installs only the client workspace. Its standalone
// player has no Capacitor runtime and leaves application exit to the browser.
const root = createRoot(document.getElementById('root')!)
async function openOnline(tab: OnlineTab) {
  location.replace('/mobile/online?tab=' + tab)
}

function retryOffline() {
  window.derasariumOffline?.retry()
}

function exitApp() {}

function render() {
  const offlineProps = { offlineState: window.derasariumOffline?.state ?? 'preparing', retryOffline } as const
  root.render(<MobilePlayer
    openOnline={openOnline}
    active={!document.hidden}
    backSignal={0}
    exitApp={exitApp}
    {...offlineProps}
  />)
}

document.addEventListener('visibilitychange', render)
window.addEventListener('derasarium:offline-state', render)
render()
