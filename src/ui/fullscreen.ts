import { useSyncExternalStore } from 'react'
import { useWin } from './windows'

/** Older iPads only know the names that start with "webkit". */
type Doc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void }
type El = HTMLElement & { webkitRequestFullscreen?: () => void }

const current = (d: Doc) => d.fullscreenElement ?? d.webkitFullscreenElement ?? null

/** Full screen for the window this is drawn in. `can` is false on iPhones, where Safari only allows it for videos. */
export function useFullscreen() {
  const doc = useWin().document as Doc
  const root = doc.documentElement as El
  const on = useSyncExternalStore(
    (f) => {
      const evs = ['fullscreenchange', 'webkitfullscreenchange']
      evs.forEach((e) => doc.addEventListener(e, f))
      return () => evs.forEach((e) => doc.removeEventListener(e, f))
    },
    () => !!current(doc),
  )
  /** Must run straight from a click or tap. */
  const toggle = () => {
    if (current(doc)) void (doc.exitFullscreen ? doc.exitFullscreen().catch(() => {}) : doc.webkitExitFullscreen?.())
    else if (root.requestFullscreen) void root.requestFullscreen().catch(() => {})
    else root.webkitRequestFullscreen?.()
  }
  return { can: !!(root.requestFullscreen || root.webkitRequestFullscreen), on, toggle }
}
