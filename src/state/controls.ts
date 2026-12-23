/** Everything a control, pad or key can do. UI components and shortcuts both call these. */
import { packPcm } from '../engine/pcm'
import { renderPart } from '../engine/part'
import type { Rack } from '../engine/dsp/rack'
import { autoTrim } from '../analysis/loudness'
import type { DeckId } from '../engine/dsp/deckbank'
import { beatAt, beatLength, snapFloor, snapNearest, timeOfBeat, type Grid } from '../engine/dsp/grid'
import { defaultUnit, FX_IDS, type FxId, type FxUnit } from '../engine/dsp/fxdefs'
import { clamp, dbToGain, trimDb } from '../engine/mixer'
import { recordingFormats } from '../engine/recorder'
import { encodeWav } from '../engine/wav'
import * as db from '../library/db'
import { selectTracks, type View } from '../library/query'
import { CUE_COLORS, type HotCue, type Track } from '../library/types'
import { loopStart } from '../engine/sampler'
import { engine } from './audio'
import { finishAnalysis, saveRecording, trackFile, updateTrack } from './library'
import { get, patchDeck, patchLook, patchMixer, set, setHot, toast, type PadMode } from './store'

export const LOOP_SIZES = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32, 64]
/** Pad values below follow the Inpulse 300 MK2 manual. */
export const ROLL_SIZES = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8]
export const TONES = [0, 1, 2, 3, -1, -2, -3, -4]
export const JUMPS = [-1, 1, -2, 2, -4, 4, -8, 8]
export const RANGES = [0.06, 0.08, 0.1, 0.12, 0.16, 0.2, 0.25, 0.33, 0.5, 1]

const deckName = (d: DeckId) => (d === 0 ? '1' : '2')
const st = (d: DeckId) => get().decks[d]
const gridOf = (d: DeckId): Grid | null => st(d).track?.grid ?? null
export const focusDeck = (d: DeckId) => get().focus !== d && set({ focus: d })

// ---- loading -----------------------------------------------------------------------------------

const loadSeq = [0, 0]

export async function loadTrack(d: DeckId, id: string) {
  const t = get().tracks.find((x) => x.id === id)
  if (!t || !engine) return
  if (st(d).playing && get().settings.protectDeck) {
    toast(`Deck ${deckName(d)} is playing. Pause it before loading another track.`, 'warn')
    return
  }
  const seq = ++loadSeq[d]
  patchDeck(d, { loading: t.title })
  focusDeck(d)
  try {
    const blob = await trackFile(t)
    const buf = await engine.ctx.decodeAudioData(await blob.arrayBuffer())
    const pcm = await packPcm(buf)
    let wave = (await db.getWave(id)) ?? null
    if (seq !== loadSeq[d]) return // another track was chosen meanwhile
    const fresh = get().tracks.find((x) => x.id === id) ?? t
    engine.loadDeck(d, pcm, fresh.grid)
    if (fresh.cue > 0) engine.send({ t: 'seek', d, pos: fresh.cue })
    engine.send({ t: 'tempo', d, v: 1 })
    if (fresh.loop) engine.send({ t: 'loop', d, start: fresh.loop.start, end: fresh.loop.end, on: false })
    heldCue[d] = false
    lastCue[d] = -1
    patchDeck(d, {
      track: fresh, wave, loading: null, playing: false, tempo: 1, synced: false, loopOn: false, loopIn: null, held: [], loopEdit: null, tone: 0, keyShift: 0,
      loopStart: fresh.loop?.start ?? 0, loopEnd: fresh.loop?.end ?? 0,
    })
    if (get().settings.autoGain) setTrim(d, autoTrim(fresh.loudness))
    updateTrack(id, { lastPlayed: Date.now(), plays: fresh.plays + 1, duration: buf.duration, source: fresh.source })
    if (!wave || fresh.analysis !== 'done') {
      wave = await finishAnalysis(id, buf, !!fresh.grid)
      const now = get().tracks.find((x) => x.id === id)
      if (st(d).track?.id === id && now) {
        patchDeck(d, { wave })
        engine.send({ t: 'grid', d, grid: now.grid })
        if (get().settings.autoGain) setTrim(d, autoTrim(now.loudness))
      }
    }
  } catch (e) {
    if (seq !== loadSeq[d]) return
    patchDeck(d, { loading: null })
    const bad = (e as Error).name === 'EncodingError'
    if (bad) updateTrack(id, { analysis: 'failed', error: 'This browser cannot decode the file.' })
    toast(bad ? `"${t.title}" can't be decoded by this browser. Converting it to MP3 or M4A will fix that.` : (e as Error).message, 'warn')
  }
}

export function eject(d: DeckId) {
  if (st(d).playing && get().settings.protectDeck) return toast(`Deck ${deckName(d)} is playing. Pause it before ejecting.`, 'warn')
  loadSeq[d]++
  engine.send({ t: 'unload', d })
  patchDeck(d, { track: null, wave: null, loading: null, playing: false, synced: false, loopOn: false, loopStart: 0, loopEnd: 0, loopIn: null, tempo: 1, held: [], gridEdit: false, tone: 0, keyShift: 0 })
}

// ---- transport ---------------------------------------------------------------------------------

const heldCue: [boolean, boolean] = [false, false]
/** the hot cue TonePlay replays */
const lastCue = [-1, -1]

export function play(d: DeckId) {
  if (!st(d).track) return
  engine.send({ t: 'play', d })
  patchDeck(d, { playing: true })
}
export function pause(d: DeckId) {
  engine.send({ t: 'pause', d })
  patchDeck(d, { playing: false })
}
export function togglePlay(d: DeckId) {
  focusDeck(d)
  if (!st(d).track) return toast(`Load a track on deck ${deckName(d)} first.`)
  if (heldCue[d]) heldCue[d] = false // PLAY pressed while CUE is held: keep going after CUE is let go
  else if (st(d).playing) pause(d)
  else play(d)
}
export function stop(d: DeckId) {
  if (!st(d).track) return
  engine.send({ t: 'cueReturn', d, pos: 0 })
  patchDeck(d, { playing: false })
}

/** Standard club-player cue button: set when paused, return when playing, audition while held on the cue point. */
export function cueDown(d: DeckId) {
  const s = st(d)
  if (!s.track) return
  focusDeck(d)
  const pos = engine.position(d)
  if (s.playing) {
    engine.send({ t: 'cueReturn', d, pos: s.track.cue })
    patchDeck(d, { playing: false })
  } else if (Math.abs(pos - s.track.cue) < 0.012) {
    heldCue[d] = true
    engine.send({ t: 'cuePlay', d, pos: s.track.cue })
    patchDeck(d, { playing: true })
  } else {
    const at = snapped(d, pos)
    updateTrack(s.track.id, { cue: at })
    engine.send({ t: 'seek', d, pos: at })
  }
}
export function cueUp(d: DeckId) {
  const s = st(d)
  if (!heldCue[d] || !s.track) return
  heldCue[d] = false
  engine.send({ t: 'cueReturn', d, pos: s.track.cue })
  patchDeck(d, { playing: false })
}

const snapped = (d: DeckId, pos: number) => {
  const g = gridOf(d)
  return Math.max(0, st(d).quantize && g ? snapNearest(g, pos) : pos)
}

export const seek = (d: DeckId, pos: number) => engine.send({ t: 'seek', d, pos: clamp(pos, 0, st(d).track?.duration ?? 0) })
export const bend = (d: DeckId, v: number) => engine.send({ t: 'bend', d, v })
export function beatJump(d: DeckId, dir: 1 | -1) {
  jumpBy(d, dir * st(d).jumpBeats)
}
export const jumpBy = (d: DeckId, beats: number) => {
  if (st(d).track) engine.send({ t: 'beatJump', d, v: beats })
}
export const setJumpBeats = (d: DeckId, k: 1 | -1) => patchDeck(d, { jumpBeats: clamp(st(d).jumpBeats * (k > 0 ? 2 : 0.5), 0.5, 64) })

// ---- tempo and sync ----------------------------------------------------------------------------

export function setTempo(d: DeckId, tempo: number) {
  const { range } = st(d)
  const v = clamp(tempo, Math.max(0.05, 1 - range), 1 + range)
  engine.send({ t: 'tempo', d, v })
  patchDeck(d, { tempo: v, synced: false })
}
export function setRange(d: DeckId, range: number) {
  patchDeck(d, { range })
  const t = st(d).tempo
  if (!st(d).synced && Math.abs(t - 1) > range) setTempo(d, t)
}
export function toggleSync(d: DeckId) {
  const s = st(d)
  const o = st((1 - d) as DeckId)
  if (s.synced) {
    engine.send({ t: 'sync', d, on: false })
    // Keep the matched speed, widening the fader range if it lies outside.
    const range = RANGES.find((r) => Math.abs(s.tempo - 1) <= r) ?? 0.5
    patchDeck(d, { synced: false, range: Math.max(range, s.range) })
    engine.send({ t: 'tempo', d, v: s.tempo })
    return
  }
  if (!s.track || !o.track) return toast('Sync needs a track on both decks.')
  if (!s.track.grid || !o.track.grid) return toast('Sync needs a beatgrid on both tracks. Open Grid on the deck to set one.', 'warn')
  engine.send({ t: 'sync', d, on: true })
  patchDeck(d, { synced: true })
  patchDeck((1 - d) as DeckId, { synced: false })
}
/** Move the whole song up or down in key without changing its speed. */
export function shiftKey(d: DeckId, by: number) {
  const s = st(d)
  if (!s.track) return
  const keyShift = by === 0 ? 0 : clamp(s.keyShift + by, -12, 12)
  engine.send({ t: 'tone', d, v: keyShift + s.tone })
  patchDeck(d, { keyShift })
}
/** The key you hear, with any shift. */
export const keyNow = (k: number | null | undefined, shift: number) => (k === null || k === undefined ? null : (((k % 12) + shift + 24) % 12) + (k < 12 ? 0 : 12))
/** SHIFT + SYNC: this deck leads and the other one follows it. */
export function makeLead(d: DeckId) {
  const o = (1 - d) as DeckId
  if (st(d).synced) {
    toggleSync(d)
    if (st(o).track?.grid) toggleSync(o)
  } else if (!st(o).synced) engine.send({ t: 'lead', d })
  toast(`Deck ${deckName(d)} leads. The other deck matches it.`)
}
export function toggleOpt(d: DeckId, key: 'keylock' | 'quantize' | 'slip') {
  const on = !st(d)[key]
  patchDeck(d, { [key]: on })
  engine.send({ t: 'opt', d, key, on })
}

// ---- loops -------------------------------------------------------------------------------------

const saveLoop = (d: DeckId, start: number, end: number) => {
  const t = st(d).track
  if (t) updateTrack(t.id, { loop: { start, end } })
}

export function toggleLoop(d: DeckId) {
  const s = st(d)
  if (!s.track) return
  if (s.loopOn) return exitLoop(d)
  engine.send({ t: 'autoLoop', d, v: s.loopBeats })
  // The engine picks the exact start; remember it once it reports back.
  setTimeout(() => {
    const n = engine.status[d]
    if (n.loopOn && Number.isNaN(n.slipPos)) saveLoop(d, n.loopStart, n.loopEnd)
  }, 80)
}
export function exitLoop(d: DeckId) {
  engine.send({ t: 'loopExit', d })
  patchDeck(d, { loopOn: false, loopEdit: null })
}
export function reloop(d: DeckId) {
  const s = st(d)
  if (s.loopOn) return exitLoop(d)
  if (s.loopEnd > s.loopStart) engine.send({ t: 'reloop', d })
}
export function loopIn(d: DeckId) {
  if (!st(d).track) return
  patchDeck(d, { loopIn: snapped(d, engine.position(d)) })
}
export function loopOut(d: DeckId) {
  const s = st(d)
  if (!s.track || s.loopIn === null) return
  const g = gridOf(d)
  let end = snapped(d, engine.position(d))
  if (end <= s.loopIn) end = s.loopIn + (g ? beatLength(g) : 0.5)
  engine.send({ t: 'loop', d, start: s.loopIn, end, on: true })
  saveLoop(d, s.loopIn, end)
  patchDeck(d, { loopIn: null })
}
/** Board IN and OUT: mark a loop, or, while one is running, pick the end that the jog wheel moves. */
export function loopPoint(d: DeckId, which: 'in' | 'out') {
  const s = st(d)
  if (s.loopOn) patchDeck(d, { loopEdit: s.loopEdit === which ? null : which })
  else if (which === 'in') loopIn(d)
  else loopOut(d)
}
export function moveLoopPoint(d: DeckId, seconds: number) {
  const s = st(d)
  if (!s.loopOn || !s.loopEdit || !s.track) return
  const start = s.loopEdit === 'in' ? clamp(s.loopStart + seconds, 0, s.loopEnd - 0.02) : s.loopStart
  const end = s.loopEdit === 'out' ? clamp(s.loopEnd + seconds, s.loopStart + 0.02, s.track.duration) : s.loopEnd
  engine.send({ t: 'loop', d, start, end, on: true })
  patchDeck(d, { loopStart: start, loopEnd: end })
  saveLoop(d, start, end)
}
export function resizeLoop(d: DeckId, k: 0.5 | 2) {
  const s = st(d)
  const next = clamp(s.loopBeats * k, LOOP_SIZES[0], LOOP_SIZES[LOOP_SIZES.length - 1])
  patchDeck(d, { loopBeats: next })
  if (s.loopOn) {
    engine.send({ t: 'loopResize', d, v: k })
    saveLoop(d, s.loopStart, s.loopStart + (s.loopEnd - s.loopStart) * k)
  }
}

// ---- pads --------------------------------------------------------------------------------------

export function setPadMode(d: DeckId, padMode: PadMode) {
  const was = st(d)
  releaseAll(d)
  if (was.padMode === 'tone' && padMode !== 'tone' && was.tone) {
    engine.send({ t: 'tone', d, v: was.keyShift })
    patchDeck(d, { tone: 0 })
  }
  if (was.padMode === 'sliceloop' && padMode !== 'sliceloop' && was.loopOn) exitLoop(d)
  patchDeck(d, { padMode, padEdit: false })
  if (padMode === 'sliceloop' && was.padMode !== 'sliceloop') holdSection(d)
}
/** Slicer Loop keeps the sliced section going round instead of moving on with the track. */
function holdSection(d: DeckId) {
  const sl = st(d).loopOn ? null : sliceInfo(d)
  if (!sl) return
  engine.send({ t: 'loop', d, start: Math.max(0, sl.start), end: sl.start + sl.len * 8, on: true })
  patchDeck(d, { loopOn: true, loopStart: Math.max(0, sl.start), loopEnd: sl.start + sl.len * 8 })
}

const padStack: [number[], number[]] = [[], []]
const mark = (d: DeckId) => patchDeck(d, { held: padStack[d].slice() })

export function padDown(d: DeckId, i: number) {
  const s = st(d)
  focusDeck(d)
  if (s.padMode === 'sampler') return triggerSample(d * 8 + i)
  if (s.padMode === 'fx') return rackPad(d, i)
  if (!s.track) return
  if (s.padMode === 'cue') return hotCue(d, i)
  if (s.padMode === 'tone') return tonePad(d, i)
  if (s.padMode === 'jump') return jumpBy(d, JUMPS[i])
  if (s.padMode === 'sliceloop' && !s.loopOn) holdSection(d)
  padStack[d] = [...padStack[d].filter((x) => x !== i), i]
  mark(d)
  startHeld(d, i)
}
/** SHIFT + pad: delete a hot cue, or stop a sample. */
export function padShift(d: DeckId, i: number) {
  const { padMode } = st(d)
  if (padMode === 'cue') editHotCue(d, i, null)
  else if (padMode === 'sampler') engine.sampler.stop(d * 8 + i)
}
export function padUp(d: DeckId, i: number) {
  if (!padStack[d].includes(i)) return
  const wasTop = padStack[d][padStack[d].length - 1] === i
  padStack[d] = padStack[d].filter((x) => x !== i)
  mark(d)
  const next = padStack[d][padStack[d].length - 1]
  if (next === undefined) endHeld(d)
  else if (wasTop) startHeld(d, next)
}
function startHeld(d: DeckId, i: number) {
  const s = st(d)
  if (s.padMode === 'roll') return engine.send({ t: 'roll', d, v: ROLL_SIZES[i] })
  const sl = sliceInfo(d)
  if (!sl) return
  engine.send({ t: 'slice', d, start: sl.start + i * sl.len, len: sl.len })
}
function endHeld(d: DeckId) {
  engine.send({ t: 'heldEnd', d })
  frozen[d] = null
}
export function releaseAll(d: DeckId) {
  if (!padStack[d].length) return
  padStack[d] = []
  mark(d)
  endHeld(d)
}

const frozen: [{ start: number; len: number } | null, { start: number; len: number } | null] = [null, null]
/** The section being sliced: whole bars around the playhead, frozen while a slice pad is held. */
export function sliceInfo(d: DeckId): { start: number; len: number } | null {
  if (frozen[d] && padStack[d].length) return frozen[d]
  const s = st(d)
  const g = gridOf(d)
  if (!s.track || !g) return null
  if (s.padMode === 'sliceloop' && s.loopOn) return { start: s.loopStart, len: (s.loopEnd - s.loopStart) / 8 }
  const beat = beatAt(g, engine.position(d, true))
  const info = { start: timeOfBeat(g, Math.floor(beat / s.sliceBeats + 1e-6) * s.sliceBeats), len: (s.sliceBeats / 8) * beatLength(g) }
  if (padStack[d].length) frozen[d] = info
  return info
}

function hotCue(d: DeckId, i: number) {
  const s = st(d)
  const t = s.track!
  if (s.padEdit) return
  const c = t.hotCues[i]
  lastCue[d] = i
  if (!c) {
    const cue: HotCue = s.loopOn ? { pos: s.loopStart, end: s.loopEnd, color: CUE_COLORS[i] } : { pos: snapped(d, engine.position(d)), color: CUE_COLORS[i] }
    return updateTrack(t.id, (x) => setHot(x, i, cue))
  }
  if (c.end) engine.send({ t: 'loop', d, start: c.pos, end: c.end, on: true, jump: true })
  else engine.send({ t: 'seek', d, pos: c.pos, keepPhase: true })
  if (!s.playing) play(d)
}
/** TonePlay: the last hot cue, played higher or lower without changing speed. */
function tonePad(d: DeckId, i: number) {
  const { hotCues } = st(d).track!
  const c = hotCues[lastCue[d]] ?? hotCues.find(Boolean)
  if (!c) return toast('TonePlay replays a hot cue. Set one in Hot Cue mode first.')
  engine.send({ t: 'tone', d, v: TONES[i] + st(d).keyShift, pos: c.pos })
  patchDeck(d, { tone: TONES[i], playing: true })
}
export function editHotCue(d: DeckId, i: number, change: Partial<HotCue> | null) {
  const t = st(d).track
  if (!t) return
  updateTrack(t.id, (x) => setHot(x, i, change === null ? null : { ...(x.hotCues[i] ?? { pos: 0, color: CUE_COLORS[i] }), ...change }))
}
export const moveHotCueHere = (d: DeckId, i: number) => editHotCue(d, i, { pos: snapped(d, engine.position(d)), end: undefined })

// ---- beatgrid ----------------------------------------------------------------------------------

export function setGrid(d: DeckId, g: Grid) {
  const t = st(d).track
  if (!t) return
  const bpm = Math.round(clamp(g.bpm, 30, 300) * 1000) / 1000
  const grid = { bpm, anchor: g.anchor }
  updateTrack(t.id, { grid, bpm, gridConfidence: 1 })
  engine.send({ t: 'grid', d, grid })
}
export const shiftGrid = (d: DeckId, ms: number) => {
  const g = gridOf(d)
  if (g) setGrid(d, { ...g, anchor: g.anchor + ms / 1000 })
}
export const gridHere = (d: DeckId) => setGrid(d, { bpm: gridOf(d)?.bpm ?? 120, anchor: engine.position(d) })
/** Change tempo while keeping the beat nearest the playhead where it is. */
export function setBpm(d: DeckId, bpm: number) {
  const g = gridOf(d) ?? { bpm: 120, anchor: 0 }
  if (!(bpm > 0)) return
  const near = timeOfBeat(g, Math.round(beatAt(g, engine.position(d)) / 4) * 4)
  setGrid(d, { bpm, anchor: near })
}
const taps: number[] = []
export function tapTempo(d: DeckId) {
  const now = performance.now()
  if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0
  taps.push(now)
  if (taps.length > 16) taps.shift()
  if (taps.length < 4) return
  const per = (taps[taps.length - 1] - taps[0]) / (taps.length - 1) / (st(d).playing ? 1 / st(d).tempo : 1)
  setBpm(d, Math.round((60000 / per) * 10) / 10)
}

// ---- mixer and effects -------------------------------------------------------------------------

type Pair = [number, number]
const pair = <T,>(p: [T, T], d: DeckId, v: T): [T, T] => (d === 0 ? [v, p[1]] : [p[0], v])
export const setTrim = (d: DeckId, v: number) => patchMixer({ trim: pair(get().mixer.trim, d, v) as Pair })
export const setFilter = (d: DeckId, v: number) => patchMixer({ filter: pair(get().mixer.filter, d, v) as Pair })
export const setFader = (d: DeckId, v: number) => patchMixer({ fader: pair(get().mixer.fader, d, clamp(v, 0, 1)) as Pair })
export const togglePfl = (d: DeckId) => patchMixer({ cue: pair(get().mixer.cue, d, !get().mixer.cue[d]) })
export function setEq(d: DeckId, band: number, v: number) {
  const eq = get().mixer.eq.map((e) => e.slice()) as ReturnType<typeof get>['mixer']['eq']
  eq[d][band] = v
  patchMixer({ eq })
}
export const setXf = (v: number) => patchMixer({ xf: clamp(v, -1, 1) })

export const setFx = (id: FxId, p: Partial<FxUnit>) => set((s) => ({ fx: { ...s.fx, [id]: { ...s.fx[id], ...p } } }))
export const setFxParam = (id: FxId, i: number, v: number) => setFx(id, { params: get().fx[id].params.map((x, k) => (k === i ? v : x)) })
export const toggleFx = (id: FxId) => setFx(id, { on: !get().fx[id].on })
export const resetFx = (id: FxId) => setFx(id, { ...defaultUnit(id), on: get().fx[id].on, to: get().fx[id].to })
export const allFxOff = () => set((s) => ({ fx: Object.fromEntries(FX_IDS.map((id) => [id, { ...s.fx[id], on: false }])) as typeof s.fx }))
export function moveFx(id: FxId, by: 1 | -1) {
  const o = get().fxOrder.slice()
  const i = o.indexOf(id)
  const j = i + by
  if (j < 0 || j >= o.length) return
  ;[o[i], o[j]] = [o[j], o[i]]
  set({ fxOrder: o })
}

export const setRack = (d: DeckId, p: Partial<Rack>) => set((s) => ({ racks: pair(s.racks, d, { ...s.racks[d], ...p }) }))
export const setSlot = (d: DeckId, i: number, p: Partial<Rack['slots'][number]>) => setRack(d, { slots: get().racks[d].slots.map((x, k) => (k === i ? { ...x, ...p } : x)) })
/** The board's BEAT knob: all three effect knobs together. */
export const setMacro = (d: DeckId, beat: number) => setRack(d, { beat, slots: get().racks[d].slots.map((x) => ({ ...x, p: beat })) })
export function toggleRack(d: DeckId) {
  const r = get().racks[d]
  if (!r.on && !r.slots.some((x) => x.on)) setSlot(d, 0, { on: true })
  setRack(d, { on: !r.on })
}
export function nextRackFx(d: DeckId, i: number) {
  const { slots } = get().racks[d]
  // Skip effects already sitting in another slot.
  let k = FX_IDS.indexOf(slots[i].id)
  do k = (k + 1) % FX_IDS.length
  while (slots.some((x) => x.id === FX_IDS[k]))
  setSlot(d, i, { id: FX_IDS[k] })
}
/** ON beside one effect. Turning on the first one also turns the rack on. */
export function toggleSlot(d: DeckId, i: number) {
  const r = get().racks[d]
  const on = !(r.on && r.slots[i].on)
  if (on && !r.on) setRack(d, { on: true, slots: r.slots.map((x, k) => ({ ...x, on: k === i })) })
  else setSlot(d, i, { on })
}
function rackPad(d: DeckId, i: number) {
  if (i < 3) toggleSlot(d, i)
  else if (i === 3) {
    if (get().wide) patchLook({ fx: !get().look.fx })
    else set({ dock: get().dock === 'effects' ? 'library' : 'effects' })
  }
  else if (i < 7) nextRackFx(d, i - 4)
}

// ---- sampler -----------------------------------------------------------------------------------

/**
 * Puts the part of the song you are hearing on a sampler pad: the running loop or held slice if there is one,
 * otherwise as many beats as the loop size, from the start of the current bar.
 */
export async function grabPart(d: DeckId) {
  const s = st(d)
  if (!s.track) return toast(`Load a track on deck ${deckName(d)} first.`)
  const e = engine.status[d]
  const g = gridOf(d)
  const pos = engine.position(d)
  const beats = clamp(s.loopBeats, 1, 32)
  const beat = g ? beatLength(g) : 0.5
  let start = g ? Math.max(0, snapFloor(g, pos, Math.min(4, beats))) : pos
  let len = beats * beat
  if (e.loopOn && e.loopEnd - e.loopStart >= 0.05) {
    start = e.loopStart
    len = Math.min(32 * beat, e.loopEnd - e.loopStart)
  }
  len = Math.min(len, s.track.duration - start)
  if (len < 0.05) return toast('There is no more song left to sample here.')
  const bank = get().samples.slice(d * 8, d * 8 + 8)
  let i = bank.indexOf(null)
  // Built-in kit sounds may be replaced, last pad first. Your own never are.
  if (i < 0) i = bank.findLastIndex((x) => x?.kit)
  if (i < 0) return toast(`Deck ${deckName(d)}'s eight sampler pads are full of your own samples. Clear one first.`, 'warn')
  const tag = s.track.title.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/)[0]?.slice(0, 8) || 'Part'
  const part = await engine.grab(d, start, len)
  if (!part.channels.length) return
  const sr = engine.ctx.sampleRate
  const audio = renderPart(part.channels, part.gain, sr, { tempo: s.tempo, keylock: s.keylock, semitones: s.tone + s.keyShift, gain: dbToGain(trimDb(get().mixer.trim[d])) })
  await loadSample(d * 8 + i, encodeWav(audio, sr), `${tag} ${i + 1}`)
  if (!padStack[d].length) setPadMode(d, 'sampler')
  const n = Math.round((len / beat) * 100) / 100
  toast(`${n} ${n === 1 ? 'beat' : 'beats'} sampled to pad ${i + 1} on deck ${deckName(d)}. Press ${i + 1} to play it.`)
}

export function triggerSample(slot: number) {
  const s = get().samples[slot]
  if (!s) return
  if (s.loop && engine.sampler.isPlaying(slot)) return engine.sampler.stop(slot)
  let when = 0
  let offset = 0
  if (s.loop) {
    // Loops start on the next beat of whatever is leading the mix.
    const l = engine.leader
    const g = gridOf(l)
    if (g && get().decks[l].playing && get().decks[l].quantize) {
      const t = loopStart(beatAt(g, engine.renderPosition(l)), beatLength(g) / engine.status[l].tempo, engine.ctx.currentTime)
      when = t.when
      offset = t.offset
    }
  }
  engine.sampler.play(slot, s.loop, when, offset)
}
export async function loadSample(slot: number, file: Blob, name: string, loop = false, kit?: string) {
  try {
    const buf = await engine.ctx.decodeAudioData(await file.arrayBuffer())
    if (buf.duration > 60) return toast('Samples can be up to 60 seconds. Load longer files on a deck.', 'warn')
    engine.sampler.setBuffer(slot, buf)
    const info = { name, loop, volume: 0.8, kit }
    engine.sampler.setVolume(slot, info.volume)
    set((s) => ({ samples: s.samples.map((x, i) => (i === slot ? info : x)) }))
    await db.putSample({ slot, blob: file, ...info })
  } catch {
    toast(`"${name}" can't be read as audio.`, 'warn')
  }
}
export async function patchSample(slot: number, p: Partial<{ loop: boolean; volume: number; name: string }>) {
  const cur = get().samples[slot]
  if (!cur) return
  const n = { ...cur, ...p }
  if (p.volume !== undefined) engine.sampler.setVolume(slot, p.volume)
  if (p.loop !== undefined) engine.sampler.stop(slot)
  set((s) => ({ samples: s.samples.map((x, i) => (i === slot ? n : x)) }))
  clearTimeout(sampleTimers[slot])
  sampleTimers[slot] = setTimeout(async () => {
    const saved = (await db.allSamples()).find((x) => x.slot === slot)
    if (saved) await db.putSample({ ...saved, ...get().samples[slot]! })
  }, 300)
}
const sampleTimers: ReturnType<typeof setTimeout>[] = []
export function clearSample(slot: number) {
  engine.sampler.setBuffer(slot, null)
  set((s) => ({ samples: s.samples.map((x, i) => (i === slot ? null : x)) }))
  void db.deleteSample(slot)
}
/** Tempo of the mix right now, or null when nothing with a beatgrid is playing. */
export function mixBpm(): number | null {
  const s = get()
  const d = s.decks[engine.leader].playing ? engine.leader : s.decks[0].playing ? 0 : 1
  const g = gridOf(d)
  return g && s.decks[d].playing ? g.bpm * engine.status[d].tempo : null
}

/** Put a built-in kit on one deck's sampler pads. Your own samples are never replaced without asking. */
export function loadKit(id: string, bank: 0 | 1) {
  const mine = get().samples.slice(bank * 8, bank * 8 + 8).filter((x) => x && !x.kit).length
  if (!mine) return fillKit(id, bank)
  set({
    dialog: {
      kind: 'confirm', title: 'Replace samples?', yes: 'Replace',
      body: `Deck ${deckName(bank)}'s pads hold ${mine} ${mine === 1 ? 'sample' : 'samples'} that may be your own. Loading a kit removes ${mine === 1 ? 'it' : 'them'} from the sampler. Your original files are not touched.`,
      run: () => void fillKit(id, bank),
    },
  })
}
const kitSeq = [0, 0]
async function fillKit(id: string, bank: 0 | 1) {
  const seq = ++kitSeq[bank]
  const { KITS, renderSound } = await import('../demo/kits')
  const kit = KITS.find((k) => k.id === id)
  if (!kit) return
  const sr = engine.ctx.sampleRate
  const live = mixBpm()
  const bpm = live ?? 124
  for (const [i, k] of kit.sounds.entries()) {
    if (seq !== kitSeq[bank]) return // a different kit was picked meanwhile
    await loadSample(bank * 8 + i, encodeWav([renderSound(k, sr, bpm)], sr), k.name, k.loop, id)
    await new Promise((r) => setTimeout(r)) // let the screen keep up while a mix is running
  }
  const timed = kit.sounds.some((k) => k.timed)
  toast(`${kit.name} kit is on deck ${deckName(bank)}'s sampler pads${timed ? `, made for ${bpm.toFixed(1)} BPM${live ? '' : ' because nothing is playing'}` : ''}.`)
}

// ---- preview, recording, library navigation ----------------------------------------------------

export async function togglePreview(t: Track) {
  if (get().preview?.id === t.id) return stopPreview()
  try {
    const blob = await trackFile(t)
    set({ preview: { id: t.id, playing: false } })
    await engine.preview.play(blob, 0)
    set({ preview: { id: t.id, playing: true } })
    // Skip the intro so you hear the main part straight away.
    if (t.duration > 60) engine.preview.seek(t.duration * 0.3)
    if (get().settings.output === 'single' && get().decks.some((d) => d.playing))
      toast('This preview is playing through your only output, on top of the mix. It is not recorded.', 'info', { label: 'Set up headphones', run: () => set({ dialog: { kind: 'settings', tab: 'audio' } }) })
  } catch (e) {
    set({ preview: null })
    if ((e as Error).name !== 'AbortError') toast(`Can't preview "${t.title}". ${(e as Error).message}`, 'warn')
  }
}
export function stopPreview() {
  engine.preview.stop()
  set({ preview: null })
}

export async function toggleRecord() {
  if (get().rec === 'idle') {
    const f = recordingFormats()
    const format = f.find((x) => x.id === get().settings.recFormat) ?? f[0]
    await engine.resume()
    engine.recorder.start(format)
    set({ rec: 'recording' })
  } else {
    const r = await engine.recorder.stop()
    set({ rec: 'idle' })
    if (!r) return
    const name = 'Mix ' + new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    await saveRecording({ name, seconds: r.seconds, ext: r.format.ext, blob: r.blob })
    toast('Recording saved.', 'info', { label: 'Show', run: () => set({ dock: 'recordings' }) })
  }
}
export function pauseRecord() {
  if (get().rec === 'recording') engine.recorder.pause()
  else engine.recorder.resume()
  set({ rec: engine.recorder.state })
}

// ---- browsing ----------------------------------------------------------------------------------

export function setView(view: View) {
  const own = get().sort === 'order' || get().sort === 'lastPlayed'
  set({
    view, selected: [],
    ...(view.kind === 'playlist' || view.kind === 'match' ? { sort: 'order' as const, sortDir: 1 as const }
      : view.kind === 'recent' ? { sort: 'lastPlayed' as const, sortDir: -1 as const }
        : own ? { sort: 'addedAt' as const, sortDir: -1 as const } : {}),
  })
}
/** ASSISTANT: songs that would follow the one playing, or back to the whole library. */
export function toggleAssist() {
  const s = get()
  set({ dock: 'library', browse: 'tracks' })
  if (s.view.kind === 'match') return setView({ kind: 'all' })
  const lead = s.decks[engine.leader].playing || !s.decks[1 - engine.leader].track ? engine.leader : ((1 - engine.leader) as DeckId)
  const t = s.decks[lead].track ?? s.decks[1 - lead].track
  if (!t) return toast('Load a track first. The assistant suggests songs that go with it.')
  if (!t.bpm) return toast('The assistant needs a tempo for the loaded track.')
  set({ search: '' })
  setView({ kind: 'match', id: t.id })
  const [first] = visibleTracks()
  if (first) set({ selected: [first.id] })
  else toast(`Nothing in your library is close to ${t.bpm.toFixed(0)} BPM.`)
}
/** Turning the BROWSER encoder. */
export function browseBy(by: 1 | -1) {
  const s = get()
  if (s.browse === 'tracks') return moveSelection(by)
  const all: View[] = [
    { kind: 'all' }, { kind: 'favorites' }, { kind: 'recent' },
    ...s.playlists.map((p): View => ({ kind: 'playlist', id: p.id })),
    ...[...new Set(s.tracks.flatMap((t) => t.tags))].sort().map((tag): View => ({ kind: 'tag', tag })),
  ]
  const i = all.findIndex((v) => JSON.stringify(v) === JSON.stringify(s.view))
  setView(all[clamp(i < 0 ? 0 : i + by, 0, all.length - 1)])
}
/** Pressing it switches between songs and the list of playlists; SHIFT goes back to all tracks. */
export function browsePress(shift: boolean) {
  set({ dock: 'library' })
  if (shift) {
    setView({ kind: 'all' })
    set({ browse: 'tracks' })
  } else set({ browse: get().browse === 'tracks' ? 'lists' : 'tracks' })
}

export function visibleTracks() {
  const s = get()
  return selectTracks(s.tracks, s.playlists, s.view, s.search, s.sort, s.sortDir)
}
export function moveSelection(by: 1 | -1) {
  const l = visibleTracks()
  if (!l.length) return
  const i = l.findIndex((t) => t.id === get().selected[get().selected.length - 1])
  set({ selected: [l[clamp(i < 0 ? 0 : i + by, 0, l.length - 1)].id] })
}
export function loadSelected(d?: DeckId) {
  const id = get().selected[get().selected.length - 1]
  if (!id) return toast('Select a track in the library first.')
  void loadTrack(d ?? freeDeck(), id)
}
/** The deck to use for a double-click: an empty one, else a paused one. */
export function freeDeck(): DeckId {
  const [a, b] = get().decks
  if (!a.track) return 0
  if (!b.track) return 1
  if (a.playing !== b.playing) return a.playing ? 1 : 0
  return get().focus
}
export const setZoom = (z: number) => set({ zoom: clamp(z, 25, 600) })
export const toggleGuide = () => set((s) => ({ guide: !s.guide }))
