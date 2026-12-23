import '@fontsource-variable/archivo/wdth.css'
import './ui/styles.css'
import './ui/board.css'
import './ui/studio.css'
import { createRoot } from 'react-dom/client'
import { resumeLink } from './link/host'
import { startAudio } from './state/audio'
import { openLibrary } from './state/library'
import { get, startSavingPrefs } from './state/store'
import { App } from './ui/App'

async function boot() {
  startSavingPrefs()
  await startAudio()
  createRoot(document.getElementById('root')!).render(<App />)
  await openLibrary()
  if (get().audio !== 'failed') resumeLink()
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
}
void boot()
