import type { DeckId } from '../engine/dsp/deckbank'
import { get, set } from '../state/store'

/**
 * SHIFT on the board. Hold it with a finger, hold Shift on the keyboard (works on both decks), or click it once
 * with the mouse to arm it for the next button.
 */
const held: [boolean, boolean] = [false, false]
const armed: [boolean, boolean] = [false, false]
const used: [boolean, boolean] = [false, false]
const since = [0, 0]
let key = false

function update() {
  const next: [boolean, boolean] = [key || held[0] || armed[0], key || held[1] || armed[1]]
  const now = get().shift
  if (next[0] !== now[0] || next[1] !== now[1]) set({ shift: next })
}
export function shiftDown(d: DeckId) {
  held[d] = true
  used[d] = false
  since[d] = performance.now()
  update()
}
export function shiftUp(d: DeckId) {
  if (!held[d]) return
  held[d] = false
  armed[d] = !armed[d] && !used[d] && performance.now() - since[d] < 400
  update()
}
/** Call when a button has used SHIFT, so a click on SHIFT counts for one button only. */
export function shiftSpent(d: DeckId) {
  used[d] = true
  armed[d] = false
  update()
}
export function shiftKey(on: boolean) {
  key = on
  update()
}
