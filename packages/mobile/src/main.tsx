import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import '../../client/src/styles/tokens.css'
import '../../client/src/index.css'
import '../../client/src/styles/arcade.css'
import '../../client/src/styles/identity.css'
import MobilePlayer from '../../client/src/mobile/MobilePlayer'

const root = createRoot(document.getElementById('root')!)
let backSignal = 0
let nativeActive = true

function exitApp() {
  if (Capacitor.getPlatform() === 'android') void App.exitApp()
}

function render() {
  root.render(<MobilePlayer active={nativeActive && !document.hidden} backSignal={backSignal} exitApp={exitApp} />)
}

// These listeners live as long as the one application root. A native pause
// and a document visibility event may arrive in either order.
document.addEventListener('visibilitychange', render)
if (Capacitor.isNativePlatform()) {
  void App.addListener('appStateChange', ({ isActive }) => {
    nativeActive = isActive
    render()
  })
  if (Capacitor.getPlatform() === 'android') {
    void App.addListener('backButton', () => {
      backSignal++
      render()
    })
  }
}
render()
