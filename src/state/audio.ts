import { AudioEngine } from '../engine/engine'
import type { DeckId } from '../engine/dsp/deckbank'
import { calmly } from './calm'
import { get, patchDeck, set, toast, useStore } from './store'
import * as db from '../library/db'
import { FX_IDS } from '../engine/dsp/fxdefs'
import { rackUnits } from '../engine/dsp/rack'

export let engine: AudioEngine
/** A linked device has no sound of its own; it puts a stand-in here. */
export const setEngine = (e: AudioEngine) => void (engine = e)

/** Builds the engine and pushes every saved control value into it. */
export async function startAudio() {
  try {
    engine = new AudioEngine(get().settings.latency)
    if (import.meta.env.DEV || new URLSearchParams(location.search).has('test')) Object.assign(window, { dj: { engine, get, set } })
    await engine.init()
  } catch (e) {
    const insecure = (e as Error).message === 'insecure' || !window.isSecureContext
    set({
      audio: 'failed',
      audioError: insecure
        ? 'Audio needs a secure address. Open this page with https:// (or on localhost). Plain http:// addresses on your network are blocked by the browser.'
        : `The audio engine could not start: ${(e as Error).message}`,
    })
    return
  }
  // iPad: play through the speaker even with the mute switch on, like a music app.
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (session) session.type = 'playback'

  applyAll()
  engine.onDeckChange = (d, now, before) => {
    // Moving the tempo changes this on every report, faster than the screen needs.
    calmly(() => patchDeck(d, {
      playing: now.playing, tempo: now.tempo, synced: now.synced, loopOn: now.loopOn,
      ...(now.loopOn ? {} : { loopEdit: null }),
      // Rolls and slices borrow the loop; don't show those as the deck's own loop.
      ...(Number.isNaN(now.slipPos) ? { loopStart: now.loopStart, loopEnd: now.loopEnd } : { loopOn: get().decks[d].loopOn }),
    }))
    if (now.playing !== before.playing) wakeLock()
  }
  engine.sampler.onChange = (samplesPlaying) => set({ samplesPlaying })
  engine.preview.onChange = () => {
    const p = get().preview
    if (p) set({ preview: engine.preview.playing ? { ...p, playing: true } : null })
  }

  const sync = () => {
    const st = engine.ctx.state as string
    set({ audio: st === 'running' ? 'running' : 'locked' })
  }
  engine.ctx.addEventListener('statechange', sync)
  sync()
  // Browsers only start audio after a tap or key press. iOS can also interrupt it later (a call, Siri),
  // so keep listening rather than unlocking once.
  const unlock = () => void (engine.ctx.state !== 'running' && engine.resume().catch(() => {}))
  for (const ev of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(ev, unlock, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wakeLock())

  // Mixer, effects and settings changes flow one way: store -> engine.
  const opt = { equalityFn: Object.is }
  useStore.subscribe((s) => s.mixer, applyMixer, opt)
  useStore.subscribe((s) => s.fx, applyFx, opt)
  useStore.subscribe((s) => s.fxOrder, applyFx, opt)
  useStore.subscribe((s) => s.racks, applyRacks, opt)
  useStore.subscribe((s) => s.settings.barSync, (on) => engine.send({ t: 'barSync', on }))
  useStore.subscribe((s) => s.settings.filterRes, () => applyMixer(get().mixer))

  await loadSamples()
  const { output, outputDevice } = get().settings
  if (output !== 'single') await setOutput(output, outputDevice)
}

const applyFx = () => engine.setFx(get().fx, get().fxOrder)

const applyRacks = () => ([0, 1] as const).forEach((d) => engine.setRack(d, rackUnits(get().racks[d])))

let last: ReturnType<typeof get>['mixer'] | null = null
function applyMixer(m = get().mixer) {
  const res = get().settings.filterRes
  const p = last
  for (const d of [0, 1] as const) {
    if (p?.trim[d] !== m.trim[d]) engine.setTrim(d, m.trim[d])
    m.eq[d].forEach((v, b) => p?.eq[d][b] !== v && engine.setEq(d, b, v))
    engine.setFilter(d, m.filter[d], res)
    if (p?.fader[d] !== m.fader[d]) engine.setFader(d, m.fader[d])
    if (p?.cue[d] !== m.cue[d]) engine.setCue(d, m.cue[d])
  }
  if (p?.xf !== m.xf || p?.curve !== m.curve) engine.setCrossfader(m.xf, m.curve)
  if (p?.master !== m.master) engine.setMaster(m.master)
  if (p?.phones !== m.phones) engine.setPhones(m.phones)
  if (p?.cueMix !== m.cueMix) engine.setCueMix(m.cueMix)
  if (p?.sampler !== m.sampler) engine.setSamplerVolume(m.sampler)
  if (p?.samplerCue !== m.samplerCue) engine.setSamplerCue(m.samplerCue)
  if (p?.monitor !== m.monitor) engine.router.setMonitor(m.monitor)
  last = m
}

function applyAll() {
  last = null
  applyMixer()
  applyFx()
  applyRacks()
  engine.send({ t: 'barSync', on: get().settings.barSync })
  for (const d of [0, 1] as const) sendOptions(d)
}
export function sendOptions(d: DeckId) {
  const s = get().decks[d]
  for (const key of ['keylock', 'quantize', 'slip'] as const) engine.send({ t: 'opt', d, key, on: s[key] })
}

export async function setOutput(mode: ReturnType<typeof get>['settings']['output'], device = get().settings.outputDevice) {
  const err = await engine.router.apply(mode, device)
  set((s) => ({ settings: { ...s.settings, output: engine.router.mode, outputDevice: device } }))
  if (err) toast(err, 'warn')
}

// ---- keep the screen on while music plays ------------------------------------------------------

let lock: WakeLockSentinel | null = null
async function wakeLock() {
  const want = get().decks.some((d) => d.playing) && document.visibilityState === 'visible'
  try {
    if (want && !lock && navigator.wakeLock) {
      lock = await navigator.wakeLock.request('screen')
      lock.addEventListener('release', () => (lock = null))
    } else if (!want && lock) await lock.release()
  } catch {
    /* low battery or unsupported: nothing depends on it */
  }
}

// ---- sampler storage ---------------------------------------------------------------------------

async function loadSamples() {
  const list = await db.allSamples().catch(() => [])
  const samples = get().samples.slice()
  for (const s of list) {
    try {
      engine.sampler.setBuffer(s.slot, await engine.ctx.decodeAudioData(await s.blob.arrayBuffer()))
      engine.sampler.setVolume(s.slot, s.volume)
      samples[s.slot] = { name: s.name, loop: s.loop, volume: s.volume, kit: s.kit }
    } catch {
      /* unreadable sample: leave the pad empty */
    }
  }
  set({ samples })
}

export const FX_COUNT = FX_IDS.length
