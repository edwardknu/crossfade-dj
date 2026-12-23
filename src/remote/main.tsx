import '@fontsource-variable/archivo/wdth.css'
import '../ui/styles.css'
import '../ui/board.css'
import './remote.css'
import { createRoot } from 'react-dom/client'
import { startClient } from '../link/client'
import { engine } from '../state/audio'
import { get, set } from '../state/store'
import { Remote } from './remote'

set({ zoom: 100 })
startClient()
if (new URLSearchParams(location.search).has('test')) Object.assign(window, { dj: { engine, get, set } })
// Safari zooms the page on pinch and double tap unless told not to.
for (const ev of ['gesturestart', 'dblclick']) addEventListener(ev, (e) => e.preventDefault(), { passive: false })
createRoot(document.getElementById('root')!).render(<Remote />)
