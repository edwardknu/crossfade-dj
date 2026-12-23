import { defaultUnits, FX, type FxId, type FxUnit } from './fxdefs'

/** One effect in a rack. `p` is its knob, 0..1: the beat length, or the depth for effects without one. */
export interface Slot {
  id: FxId
  on: boolean
  p: number
}
/** A three-effect rack, one per deck: ON, DEPTH and BEAT on the board; one knob per effect in the software. */
export interface Rack {
  on: boolean
  /** dry to wet */
  depth: number
  /** the board's BEAT knob, which turns all three effect knobs together */
  beat: number
  /** where it is heard: deck 1, deck 2, the whole mix */
  to: [boolean, boolean, boolean]
  slots: Slot[]
}
export const RACK_BEATS = [0.125, 0.25, 0.5, 0.75, 1, 2, 4, 8, 16]
export const rackBeats = (v: number) => RACK_BEATS[Math.round(v * (RACK_BEATS.length - 1))]
export const defaultRack = (d: 0 | 1 = 0): Rack => ({
  on: false, depth: 0.5, beat: 0.5, to: [d === 0, d === 1, false],
  slots: [{ id: 'echo', on: true, p: 0.5 }, { id: 'flanger', on: false, p: 0.5 }, { id: 'reverb', on: false, p: 0.5 }],
})
/** The beat length an effect really uses for its knob position, or null when it has none. */
export function slotBeats({ id, p }: Pick<Slot, 'id' | 'p'>): number | null {
  const beats = rackBeats(p)
  const { divs } = FX[id]
  return divs.length ? divs.reduce((a, b) => (Math.abs(Math.log2(b / beats)) < Math.abs(Math.log2(a / beats)) ? b : a)) : null
}

export function rackUnits(r: Rack): Record<FxId, FxUnit> {
  const u = defaultUnits()
  for (const s of r.slots) {
    if (!r.on || !s.on) continue
    const params = u[s.id].params.slice()
    if (s.id === 'reverb') params[0] = s.p
    if (s.id === 'crush') params[1] = s.p
    if (s.id === 'hpf' || s.id === 'lpf') params[2] = 0.5
    u[s.id] = { on: true, wet: r.depth, params, div: slotBeats(s) ?? u[s.id].div, to: r.to }
  }
  return u
}
