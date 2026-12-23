import { createContext, useContext } from 'react'
import { set, toast } from '../state/store'

/**
 * The board and the software can sit in two browser windows. Both are drawn by this page, so they share one
 * engine and one state and can't drift apart. Code that touches `window` or `document` has to ask which one.
 */
export const Win = createContext<Window & typeof globalThis>(typeof window === 'undefined' ? (null as never) : window)
export const useWin = () => useContext(Win)

type W = Window & typeof globalThis
let active: W | null = null
let second: W | null = null
export const secondWindow = () => second
export const allWindows = (): W[] => (second ? [window, second] : [window])
/** The window used last. File pickers only open from the window that was clicked. */
export const activeWindow = (): W => (active && !active.closed ? active : window)

/** Remembers when `w` was used last. */
export function watchActive(w: W) {
  const f = () => void (active = w)
  const evs = ['pointerdown', 'keydown', 'focus', 'drop'] as const
  for (const e of evs) w.addEventListener(e, f, true)
  return () => evs.forEach((e) => w.removeEventListener(e, f, true))
}

/** Must run straight from a click, or the browser blocks the window. */
export function openSecond(title: string) {
  if (second && !second.closed) return second.focus()
  const w = Math.min(1500, screen.availWidth - 40)
  const h = Math.min(940, screen.availHeight - 80)
  const p = window.open('', 'crossfade-second', `popup=yes,width=${w},height=${h},left=40,top=40`) as W | null
  if (!p) return toast('The browser blocked the second window. Allow pop-ups for this page, then try again.', 'warn')
  const doc = p.document
  doc.head.replaceChildren()
  doc.body.replaceChildren()
  doc.documentElement.lang = 'en'
  const base = doc.createElement('base')
  base.href = location.href
  const root = doc.createElement('div')
  root.id = 'root'
  doc.title = title
  doc.head.append(base)
  doc.body.append(root)
  // Styles are copied, and copied again whenever the page adds some.
  const copies = new Map<Node, Node>()
  const styles = () => {
    for (const n of document.head.querySelectorAll('style, link[rel=stylesheet], link[rel=icon]')) {
      const old = copies.get(n)
      if (old && old.textContent === n.textContent) continue
      const c = doc.importNode(n, true)
      if (n instanceof HTMLLinkElement) (c as HTMLLinkElement).href = n.href
      old ? doc.head.replaceChild(c, old) : doc.head.append(c)
      copies.set(n, c)
    }
  }
  styles()
  const seen = new MutationObserver(styles)
  seen.observe(document.head, { childList: true, subtree: true, characterData: true })
  const gone = () => {
    if (second !== p) return
    second = null
    active = window
    seen.disconnect()
    window.removeEventListener('pagehide', shut)
    set({ popup: false })
  }
  const shut = () => p.close()
  window.addEventListener('pagehide', shut)
  p.addEventListener('pagehide', () => {
    gone()
    p.close() // a reload would leave an empty page behind
  })
  second = p
  set({ popup: true })
}
export const closeSecond = () => second?.close()
