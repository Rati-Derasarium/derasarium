import { createRoot } from 'react-dom/client'
import '@derasarium/theme/theme.css'
import '../../client/src/styles/tokens.css'
import '../../client/src/index.css'
import '../../client/src/styles/arcade.css'
import '../../client/src/styles/identity.css'
import MobilePlayer from '../../client/src/mobile/MobilePlayer'

// The staging website installs only the client workspace. Its standalone
// player has no Capacitor runtime and leaves application exit to the browser.
const root = createRoot(document.getElementById('root')!)
function render() {
  root.render(<MobilePlayer active={!document.hidden} backSignal={0} exitApp={() => {}} />)
}

document.addEventListener('visibilitychange', render)
render()
