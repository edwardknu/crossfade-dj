/**
 * What the interface calls. On the computer these are the real controls. On a linked iPad or phone, the ones in
 * CALLS travel to the computer instead, so the same buttons and knobs work in both places.
 */
import * as C from './controls'
import { patchDeck as setDeck, patchMixer as setMixer } from './store'

export * from './controls'

const real = {
  focusDeck: C.focusDeck, eject: C.eject, togglePlay: C.togglePlay, stop: C.stop, cueDown: C.cueDown, cueUp: C.cueUp, seek: C.seek, bend: C.bend,
  setTempo: C.setTempo, setRange: C.setRange, toggleSync: C.toggleSync, makeLead: C.makeLead, toggleOpt: C.toggleOpt,
  toggleLoop: C.toggleLoop, loopPoint: C.loopPoint, moveLoopPoint: C.moveLoopPoint, resizeLoop: C.resizeLoop,
  setPadMode: C.setPadMode, padDown: C.padDown, padShift: C.padShift, padUp: C.padUp, grabPart: C.grabPart,
  setTrim: C.setTrim, setFilter: C.setFilter, setFader: C.setFader, togglePfl: C.togglePfl, setEq: C.setEq, setXf: C.setXf,
  setRack: C.setRack, setMacro: C.setMacro, toggleRack: C.toggleRack, nextRackFx: C.nextRackFx,
  toggleAssist: C.toggleAssist, browseBy: C.browseBy, browsePress: C.browsePress, loadSelected: C.loadSelected, toggleGuide: C.toggleGuide,
  patchMixer: setMixer, patchDeck: setDeck,
}
export type Call = keyof typeof real

/** What each call accepts. Anything else a linked device sends is ignored. */
type Kind = 'deck' | 'num' | 'bool' | 'pad' | 'band' | 'slot' | 'dir' | 'half' | 'mode' | 'opt' | 'end' | 'mixer' | 'deckbits' | 'rack'
export const CALLS: Record<Call, Kind[]> = {
  focusDeck: ['deck'], eject: ['deck'], togglePlay: ['deck'], stop: ['deck'], cueDown: ['deck'], cueUp: ['deck'], seek: ['deck', 'num'], bend: ['deck', 'num'],
  setTempo: ['deck', 'num'], setRange: ['deck', 'num'], toggleSync: ['deck'], makeLead: ['deck'], toggleOpt: ['deck', 'opt'],
  toggleLoop: ['deck'], loopPoint: ['deck', 'end'], moveLoopPoint: ['deck', 'num'], resizeLoop: ['deck', 'half'],
  setPadMode: ['deck', 'mode'], padDown: ['deck', 'pad'], padShift: ['deck', 'pad'], padUp: ['deck', 'pad'], grabPart: ['deck'],
  setTrim: ['deck', 'num'], setFilter: ['deck', 'num'], setFader: ['deck', 'num'], togglePfl: ['deck'], setEq: ['deck', 'band', 'num'], setXf: ['num'],
  setRack: ['deck', 'rack'], setMacro: ['deck', 'num'], toggleRack: ['deck'], nextRackFx: ['deck', 'slot'],
  toggleAssist: [], browseBy: ['dir'], browsePress: ['bool'], loadSelected: ['deck'], toggleGuide: [],
  patchMixer: ['mixer'], patchDeck: ['deck', 'deckbits'],
}

/** Set on a linked device: sends a call to the computer. */
export const far: { call: ((fn: Call, args: unknown[]) => void) | null } = { call: null }

/** Runs a control on this machine, linked or not. */
export const runHere = (fn: Call, args: unknown[]) => (real[fn] as (...a: unknown[]) => unknown)(...args)

const wired = Object.fromEntries(
  (Object.keys(real) as Call[]).map((fn) => [fn, (...args: unknown[]) => (far.call ? far.call(fn, args.slice(0, CALLS[fn].length)) : runHere(fn, args))]),
) as unknown as typeof real

export const {
  focusDeck, eject, togglePlay, stop, cueDown, cueUp, seek, bend, setTempo, setRange, toggleSync, makeLead, toggleOpt, toggleLoop, loopPoint, moveLoopPoint,
  resizeLoop, setPadMode, padDown, padShift, padUp, grabPart, setTrim, setFilter, setFader, togglePfl, setEq, setXf, setRack, setMacro, toggleRack, nextRackFx,
  toggleAssist, browseBy, browsePress, loadSelected, toggleGuide, patchMixer, patchDeck,
} = wired
