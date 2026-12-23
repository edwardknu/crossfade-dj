import { create, useStore as useView } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { changed, watch } from './calm'
import { defaultUnits, FX_IDS, type FxId, type FxUnit } from '../engine/dsp/fxdefs'
import { defaultRack, type Rack } from '../engine/dsp/rack'
import type { DeckId } from '../engine/dsp/deckbank'
import type { OutputMode } from '../engine/outputs'
import type { Waveform } from '../analysis/waveform'
import type { SortKey, View } from '../library/query'
import type { HotCue, Playlist, Recording, Track } from '../library/types'
import { defaultBindings, type Bindings } from '../input/shortcuts'
import type { LinkInfo } from '../link/protocol'

/** Modes 1 to 4 on the board, then 5 to 8, which it reaches with SHIFT. */
export const PAD_MODES = ['cue', 'roll', 'slicer', 'sampler', 'tone', 'fx', 'sliceloop', 'jump'] as const
export type PadMode = (typeof PAD_MODES)[number]
export type Screen = 'board' | 'software'
export type Layout = 'desktop' | 'tablet' | 'compact'
/** How the software window is laid out. The names follow DJUCED's layout menu. */
export const LOOKS = ['horizontal', 'vertical', 'samplers', 'browser', 'prepare'] as const
export interface Look {
  mode: (typeof LOOKS)[number]
  fx: boolean
  mixer: boolean
  /** deck clocks count down */
  remain: boolean
  /** waveform height in pixels, 0 for automatic */
  waves: number
  /** song list row height */
  row: number
}
export const defaultLook = (): Look => ({ mode: 'horizontal', fx: true, mixer: true, remain: true, waves: 0, row: 26 })
export type Dock = 'pads' | 'library' | 'effects' | 'sampler' | 'recordings'

export interface DeckState {
  track: Track | null
  wave: Waveform | null
  loading: string | null
  playing: boolean
  tempo: number
  range: number
  synced: boolean
  keylock: boolean
  quantize: boolean
  slip: boolean
  loopOn: boolean
  loopStart: number
  loopEnd: number
  loopBeats: number
  jumpBeats: number
  /** waiting for the loop-out press */
  loopIn: number | null
  padMode: PadMode
  padEdit: boolean
  sliceBeats: number
  gridEdit: boolean
  held: number[]
  /** touching the top of the jog wheel scratches */
  vinyl: boolean
  /** which end of the running loop the jog wheel is moving */
  loopEdit: 'in' | 'out' | null
  /** semitones added by TonePlay */
  tone: number
  /** semitones the whole song is moved by */
  keyShift: number
}

export interface Settings {
  latency: 'interactive' | 'balanced' | 'playback'
  output: OutputMode
  outputDevice: string
  layout: 'auto' | Layout
  storage: 'copy' | 'link'
  bpmRange: 'auto' | 'slow' | 'mid' | 'fast'
  autoGain: boolean
  protectDeck: boolean
  barSync: boolean
  keyStyle: 'open' | 'camelot' | 'name'
  jogMode: 'scratch' | 'nudge'
  filterRes: number
  recFormat: string
}

export interface Mixer {
  trim: [number, number]
  eq: [[number, number, number], [number, number, number]]
  filter: [number, number]
  fader: [number, number]
  cue: [boolean, boolean]
  xf: number
  curve: number
  master: number
  phones: number
  cueMix: number
  sampler: number
  samplerCue: boolean
  monitor: 'master' | 'cue'
}

export interface SampleInfo {
  name: string
  loop: boolean
  volume: number
  /** set when the sound came from a built-in kit, so another kit may replace it */
  kit?: string
}

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'warn'
  action?: { label: string; run: () => void }
  /** only for this computer, not for linked devices */
  here?: boolean
}

export type Dialog =
  | null
  | { kind: 'help' }
  | { kind: 'link' }
  | { kind: 'settings'; tab?: string }
  | { kind: 'edit'; ids: string[] }
  | { kind: 'confirm'; title: string; body: string; yes: string; run: () => void }
  | { kind: 'prompt'; title: string; value: string; yes: string; run: (v: string) => void }

export interface State {
  audio: 'loading' | 'locked' | 'running' | 'failed'
  audioError: string
  decks: [DeckState, DeckState]
  focus: DeckId
  mixer: Mixer
  fx: Record<FxId, FxUnit>
  fxOrder: FxId[]
  /** the board's effects rack, one per deck */
  racks: [Rack, Rack]
  /** SHIFT held on the board, per deck */
  shift: [boolean, boolean]
  /** beatmatch guide lights */
  guide: boolean
  /** what the board's BROWSER encoder is scrolling through */
  browse: 'tracks' | 'lists'
  /** what the main window shows; the second window, when open, shows the other one */
  screen: Screen
  popup: boolean
  samples: (SampleInfo | null)[]
  samplesPlaying: boolean[]
  tracks: Track[]
  playlists: Playlist[]
  recordings: Recording[]
  libraryReady: boolean
  view: View
  search: string
  sort: SortKey
  sortDir: 1 | -1
  selected: string[]
  importing: { done: number; total: number } | null
  preview: { id: string; playing: boolean } | null
  rec: 'idle' | 'recording' | 'paused'
  settings: Settings
  keys: Bindings
  zoom: number
  look: Look
  /** the wide layout is on screen */
  wide: boolean
  dock: Dock
  dialog: Dialog
  toasts: Toast[]
  /** iPads and phones being used as the board */
  link: LinkInfo
  storage: { used: number; quota: number; persistent: boolean } | null
}

const deck = (): DeckState => ({
  track: null, wave: null, loading: null, playing: false, tempo: 1, range: 0.08, synced: false, keylock: true, quantize: true, slip: false,
  loopOn: false, loopStart: 0, loopEnd: 0, loopBeats: 4, jumpBeats: 4, loopIn: null, padMode: 'cue', padEdit: false, sliceBeats: 8, gridEdit: false, held: [],
  vinyl: true, loopEdit: null, tone: 0, keyShift: 0,
})

export const defaultMixer = (): Mixer => ({
  trim: [0, 0], eq: [[0, 0, 0], [0, 0, 0]], filter: [0, 0], fader: [1, 1], cue: [false, false], xf: 0, curve: 0.4,
  master: 0.85, phones: 0.7, cueMix: 0, sampler: 0.8, samplerCue: false, monitor: 'master',
})
export const defaultSettings = (): Settings => ({
  latency: 'interactive', output: 'single', outputDevice: '', layout: 'auto', storage: 'copy', bpmRange: 'auto', autoGain: true,
  protectDeck: true, barSync: true, keyStyle: 'open', jogMode: 'scratch', filterRes: 0.25, recFormat: 'wav',
})

const PREFS = 'crossfade-dj.prefs'
interface Prefs {
  mixer: Mixer
  fx: Record<FxId, FxUnit>
  fxOrder: FxId[]
  settings: Settings
  keys: Bindings
  racks: [Rack, Rack]
  ui: { zoom: number; look: Look; dock: Dock; sort: SortKey; sortDir: 1 | -1; guide: boolean; screen: Screen }
  decks: Pick<DeckState, 'vinyl' | 'range' | 'keylock' | 'quantize' | 'loopBeats' | 'jumpBeats' | 'padMode' | 'sliceBeats'>[]
}

export function readPrefs(): Partial<Prefs> {
  try {
    return JSON.parse(localStorage.getItem(PREFS) ?? '{}')
  } catch {
    return {}
  }
}

/** Saved preferences on top of defaults, so new options added later get sensible values. */
export function withPrefs(p: Partial<Prefs>): Partial<State> {
  const units = defaultUnits()
  for (const id of FX_IDS) {
    const u = p.fx?.[id]
    if (u && u.params?.length === units[id].params.length) units[id] = { ...units[id], ...u }
  }
  const order = p.fxOrder?.length === FX_IDS.length && FX_IDS.every((i) => p.fxOrder!.includes(i)) ? p.fxOrder : [...FX_IDS]
  return {
    mixer: { ...defaultMixer(), ...p.mixer }, fx: units, fxOrder: order,
    settings: { ...defaultSettings(), ...p.settings, ...(p.ui && !p.ui.look ? { keyStyle: 'open' as const } : {}) }, keys: { ...defaultBindings(), ...p.keys },
    decks: [0, 1].map((i) => ({ ...deck(), ...p.decks?.[i] })) as [DeckState, DeckState],
    racks: [0, 1].map((i) => (p.racks?.[i]?.slots?.length === 3 && p.racks[i].slots.every((x) => FX_IDS.includes(x.id)) ? { ...defaultRack(i as 0 | 1), ...p.racks[i], on: false, slots: p.racks[i].slots.map((x) => ({ ...x, p: x.p ?? p.racks![i].beat ?? 0.5 })) } : defaultRack(i as 0 | 1))) as [Rack, Rack],
    ...(p.ui ?? {}),
    look: { ...defaultLook(), ...p.ui?.look },
  }
}

export const prefsOf = (s: State): Prefs => ({
  mixer: s.mixer, fx: s.fx, fxOrder: s.fxOrder, settings: s.settings, keys: s.keys, racks: s.racks,
  ui: { zoom: s.zoom, look: s.look, dock: s.dock, sort: s.sort === 'order' ? 'addedAt' : s.sort, sortDir: s.sortDir, guide: s.guide, screen: s.screen },
  decks: s.decks.map(({ vinyl, range, keylock, quantize, loopBeats, jumpBeats, padMode, sliceBeats }) => ({ vinyl, range, keylock, quantize, loopBeats, jumpBeats, padMode, sliceBeats })),
})

/** The board needs a big screen. `?view=` picks one for a single visit. */
function firstScreen(): Screen {
  if (typeof location === 'undefined') return 'software'
  const v = new URLSearchParams(location.search).get('view')
  if (v === 'board' || v === 'software') return v
  return readPrefs().ui?.screen ?? (innerWidth >= 1000 && innerHeight >= 600 ? 'board' : 'software')
}

const store = create<State>()(
  subscribeWithSelector((): State => ({
    audio: 'loading' as const, audioError: '', focus: 0 as DeckId, samples: Array(16).fill(null), samplesPlaying: Array(16).fill(false),
    tracks: [], playlists: [], recordings: [], libraryReady: false, view: { kind: 'all' as const }, search: '', sort: 'addedAt' as SortKey, sortDir: -1 as const,
    selected: [], importing: null, preview: null, rec: 'idle' as const, zoom: 150, wide: false, dock: 'library' as Dock, dialog: null, toasts: [], storage: null, link: { state: 'off', code: '', urls: [], devices: [] },
    shift: [false, false] as [boolean, boolean], guide: true, browse: 'tracks' as const, popup: false,
    ...(withPrefs(typeof localStorage === 'undefined' ? {} : readPrefs()) as Pick<State, 'decks' | 'mixer' | 'fx' | 'fxOrder' | 'settings' | 'keys' | 'racks' | 'look'>),
    screen: firstScreen(),
  })),
)

store.subscribe(changed)
const view = { ...store, subscribe: (v: (s: State, before: State) => void) => watch(v as () => void) }
function usePart(): State
function usePart<T>(pick: (s: State) => T): T
function usePart<T>(pick?: (s: State) => T) {
  return useView(view, pick ?? ((s: State) => s as T))
}
/** The interface reads through this hook, at the pace set in calm.ts. Its subscribe() hears every change at once. */
export const useStore = Object.assign(usePart, { getState: store.getState, setState: store.setState, subscribe: store.subscribe })
export const get = store.getState
export const set = store.setState

let timer: ReturnType<typeof setTimeout> | undefined
export function savePrefsNow() {
  clearTimeout(timer)
  try {
    localStorage.setItem(PREFS, JSON.stringify(prefsOf(get())))
  } catch {
    /* storage full or blocked: the session still works */
  }
}
export function startSavingPrefs() {
  useStore.subscribe(
    (s) => [s.mixer, s.fx, s.fxOrder, s.settings, s.keys, s.zoom, s.look, s.dock, s.sort, s.sortDir, s.decks[0].range, s.decks[1].range, s.decks[0].padMode, s.decks[1].padMode, s.decks[0].keylock, s.decks[1].keylock, s.decks[0].quantize, s.decks[1].quantize, s.decks[0].loopBeats, s.decks[1].loopBeats, s.decks[0].vinyl, s.decks[1].vinyl, s.racks, s.guide, s.screen] as const,
    () => {
      clearTimeout(timer)
      timer = setTimeout(savePrefsNow, 400)
    },
    { equalityFn: (a, b) => a.every((v, i) => v === b[i]) },
  )
  addEventListener('pagehide', savePrefsNow)
}

export function patchDeck(d: DeckId, p: Partial<DeckState>) {
  set((s) => {
    const decks = s.decks.slice() as [DeckState, DeckState]
    decks[d] = { ...decks[d], ...p }
    return { decks }
  })
}
export const patchLook = (p: Partial<Look>) => set((s) => ({ look: { ...s.look, ...p } }))
export const patchMixer = (p: Partial<Mixer>) => set((s) => ({ mixer: { ...s.mixer, ...p } }))

let toastId = 0
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], here?: boolean) {
  const id = ++toastId
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text), { id, text, kind, action, here }].slice(-3) }))
  setTimeout(() => dismissToast(id), action || kind === 'warn' ? 9000 : 4000)
}
export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
export const setHot = (t: Track, i: number, c: HotCue | null): Track => ({ ...t, hotCues: t.hotCues.map((h, k) => (k === i ? c : h)) })
