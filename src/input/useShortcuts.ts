import { useEffect } from 'react'
import type { DeckId } from '../engine/dsp/deckbank'
import { FX_IDS } from '../engine/dsp/fxdefs'
import * as A from '../state/actions'
import { engine } from '../state/audio'
import { get, PAD_MODES, set, type PadMode } from '../state/store'
import { allWindows, useWin } from '../ui/windows'
import { actionFor, chord, isTyping } from './shortcuts'

/** Runs an action by id. `down` is false on key release, which only hold-type actions receive. */
export function runAction(id: string, down: boolean) {
  const [name, arg] = id.split(':')
  const s = get()
  const d: DeckId = arg === '0' ? 0 : arg === '1' ? 1 : s.focus
  const i = Number(arg)
  switch (name) {
    case 'play': return A.togglePlay(d)
    case 'cue': return down ? A.cueDown(d) : A.cueUp(d)
    case 'focus': return set({ focus: (1 - s.focus) as DeckId })
    case 'nudgeBack': return A.bend(d, down ? -0.04 : 0)
    case 'nudgeFwd': return A.bend(d, down ? 0.04 : 0)
    case 'pad': return down ? A.padDown(s.focus, i) : ([0, 1] as const).forEach((k) => A.padUp(k, i))
    case 'clearCue': return A.padShift(s.focus, i)
    case 'grab': return void A.grabPart(d)
    case 'mode-cue': case 'mode-tone': case 'mode-slicer': case 'mode-sampler': return A.setPadMode(d, name.slice(5) as PadMode)
    case 'padMode': return A.setPadMode(d, PAD_MODES[(PAD_MODES.indexOf(s.decks[d].padMode) + 1) % PAD_MODES.length])
    case 'stopSamples': return engine.sampler.stopAll()
    case 'loop': return A.toggleLoop(d)
    case 'loopIn': return A.loopIn(d)
    case 'loopOut': return A.loopOut(d)
    case 'loopHalf': return A.resizeLoop(d, 0.5)
    case 'loopDouble': return A.resizeLoop(d, 2)
    case 'jumpBack': return A.beatJump(d, -1)
    case 'jumpFwd': return A.beatJump(d, 1)
    case 'sync': return A.toggleSync(d)
    case 'tempoUp': return A.setTempo(d, s.decks[d].tempo + 0.001)
    case 'tempoDown': return A.setTempo(d, s.decks[d].tempo - 0.001)
    case 'tempoReset': return A.setTempo(d, 1)
    case 'quantize': return A.toggleOpt(d, 'quantize')
    case 'keylock': return A.toggleOpt(d, 'keylock')
    case 'xfLeft': return A.setXf(s.mixer.xf - 0.05)
    case 'xfRight': return A.setXf(s.mixer.xf + 0.05)
    case 'xfCentre': return A.setXf(0)
    case 'volUp': return A.setFader(d, s.mixer.fader[d] + 0.04)
    case 'volDown': return A.setFader(d, s.mixer.fader[d] - 0.04)
    case 'pfl': return A.togglePfl(d)
    case 'fx': return A.toggleFx(FX_IDS[i])
    case 'fxOff': return A.allFxOff()
    case 'selUp': return A.moveSelection(-1)
    case 'selDown': return A.moveSelection(1)
    case 'load': return A.loadSelected(d)
    case 'loadFree': return A.loadSelected()
    case 'preview': {
      const t = s.tracks.find((x) => x.id === s.selected[s.selected.length - 1])
      return s.preview ? A.stopPreview() : t && void A.togglePreview(t)
    }
    case 'search': {
      set({ dock: 'library' })
      return void setTimeout(() => {
        for (const w of allWindows()) {
          const box = w.document.querySelector<HTMLInputElement>('#search')
          if (box) return w.focus(), box.focus()
        }
      })
    }
    case 'record': return void A.toggleRecord()
    case 'zoomIn': return A.setZoom(s.zoom * 1.25)
    case 'zoomOut': return A.setZoom(s.zoom / 1.25)
    case 'help': return set({ dialog: { kind: 'help' } })
  }
}

export function useShortcuts() {
  const win = useWin()
  useEffect(() => {
    const held = new Map<string, string>()
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || get().dialog || !engine) return
      const c = chord(e)
      const a = c && actionFor(get().keys, c)
      if (!a) return
      // Let a button or slider reached with Tab keep its own Enter key.
      if (e.code === 'Enter' && (e.target as HTMLElement).matches?.('button:focus-visible, a:focus-visible')) return
      e.preventDefault()
      if (e.repeat && !a.repeat) return
      if (a.hold) held.set(e.code, a.id)
      runAction(a.id, true)
    }
    const up = (e: KeyboardEvent) => {
      const id = held.get(e.code)
      if (!id) return
      held.delete(e.code)
      runAction(id, false)
    }
    // Losing focus means key-ups never arrive, so let go of everything.
    const blur = () => {
      for (const id of held.values()) runAction(id, false)
      held.clear()
      if (engine) for (const d of [0, 1] as const) A.releaseAll(d)
    }
    win.addEventListener('keydown', down)
    win.addEventListener('keyup', up)
    win.addEventListener('blur', blur)
    return () => {
      win.removeEventListener('keydown', down)
      win.removeEventListener('keyup', up)
      win.removeEventListener('blur', blur)
    }
  }, [win])
}
