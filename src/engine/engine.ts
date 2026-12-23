import workletCode from './worklet/processors.worklet.ts?worklet'
import { crossfade, cueMixGains, dbToGain, eqGain, faderGain, filterFreqs, trimDb } from './mixer'
import type { DeckStatus } from './dsp/deck'
import type { DeckCommand, DeckId } from './dsp/deckbank'
import type { FxId, FxUnit } from './dsp/fxdefs'
import type { Grid } from './dsp/grid'
import { OutputRouter } from './outputs'
import { Preview } from './preview'
import { Recorder } from './recorder'
import { Sampler } from './sampler'

const idle = (): DeckStatus => ({
  loaded: false, playing: false, pos: 0, rate: 0, tempo: 1, loopOn: false, loopStart: 0, loopEnd: 0,
  scratching: false, slipPos: NaN, synced: false, phaseMs: NaN,
})

/** Three-band isolator with Linkwitz-Riley crossovers: flat when centred, true silence when a band is killed. */
class Isolator {
  readonly input: GainNode
  readonly output: GainNode
  readonly bands: GainNode[]
  constructor(ctx: BaseAudioContext, lowHz = 250, highHz = 2500) {
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    // Web Audio low/high-pass Q is in dB; -3.01 dB is the Butterworth value. All-pass Q is linear.
    const f = (type: BiquadFilterType, frequency: number) => new BiquadFilterNode(ctx, { type, frequency, Q: type === 'allpass' ? Math.SQRT1_2 : -3.0103 })
    const chain = (...n: AudioNode[]) => {
      n.reduce((a, b) => (a.connect(b), b))
      const g = ctx.createGain()
      n[n.length - 1].connect(g).connect(this.output)
      this.input.connect(n[0])
      return g
    }
    this.bands = [
      chain(f('lowpass', lowHz), f('lowpass', lowHz), f('allpass', highHz)),
      chain(f('highpass', lowHz), f('highpass', lowHz), f('lowpass', highHz), f('lowpass', highHz)),
      chain(f('highpass', lowHz), f('highpass', lowHz), f('highpass', highHz), f('highpass', highHz)),
    ]
  }
}

class Channel {
  trim: GainNode
  eq: Isolator
  lp: BiquadFilterNode[]
  hp: BiquadFilterNode[]
  /** after EQ and filter, before the fader: what the meter and headphones hear */
  pre: GainNode
  cue: GainNode
  fader: GainNode
  xf: GainNode
  fx: AudioWorkletNode
  constructor(ctx: AudioContext, dest: DeckId) {
    this.trim = ctx.createGain()
    this.eq = new Isolator(ctx)
    const nyq = ctx.sampleRate / 2
    this.lp = [0, 1].map(() => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: nyq }))
    this.hp = [0, 1].map(() => new BiquadFilterNode(ctx, { type: 'highpass', frequency: 0 }))
    this.pre = ctx.createGain()
    this.cue = new GainNode(ctx, { gain: 0 })
    this.fader = ctx.createGain()
    this.xf = ctx.createGain()
    this.fx = fxNode(ctx, dest)
    this.trim.connect(this.eq.input)
    this.eq.output.connect(this.lp[0]).connect(this.lp[1]).connect(this.hp[0]).connect(this.hp[1]).connect(this.pre)
    this.pre.connect(this.cue)
    // Effects sit after both faders, so echo and reverb tails ring out when a channel is closed.
    this.pre.connect(this.fader).connect(this.xf).connect(this.fx)
  }
}

const fxNode = (ctx: AudioContext, dest: 0 | 1 | 2) =>
  new AudioWorkletNode(ctx, 'dj-fx', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { dest },
  })

export interface Levels {
  master: [number, number]
  ch: [[number, number], [number, number]]
  /** gain the limiter is applying; 1 = untouched */
  reduction: number
}

/**
 * Owns every audio node. Knows nothing about React, storage or the library: callers hand it samples and
 * control values, and read back deck status and levels.
 */
export class AudioEngine {
  readonly ctx: AudioContext
  private decks!: AudioWorkletNode
  private ch!: [Channel, Channel]
  private masterFx!: AudioWorkletNode
  private limiter!: AudioWorkletNode
  private volume!: GainNode
  private cueBus!: GainNode
  private phonesCue!: GainNode
  private phonesMaster!: GainNode
  private phones!: GainNode
  private samplerBus!: GainNode
  private samplerCue!: GainNode
  router!: OutputRouter
  recorder!: Recorder
  sampler!: Sampler
  preview!: Preview

  status: [DeckStatus, DeckStatus] = [idle(), idle()]
  leader: DeckId = 0
  levels: Levels = { master: [0, 0], ch: [[0, 0], [0, 0]], reduction: 1 }
  private statusTime = 0
  private clockOffset = NaN
  /** called when a discrete deck state (playing, loop, sync...) changes, not on every position update */
  onDeckChange: (d: DeckId, now: DeckStatus, before: DeckStatus) => void = () => {}

  /** called on every report from the audio thread */
  onTick: () => void = () => {}

  constructor(latency: AudioContextLatencyCategory = 'interactive') {
    this.ctx = new AudioContext({ latencyHint: latency })
  }

  async init() {
    const { ctx } = this
    if (!ctx.audioWorklet) throw new Error('insecure')
    const url = URL.createObjectURL(new Blob([workletCode], { type: 'text/javascript' }))
    try {
      await ctx.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    this.decks = new AudioWorkletNode(ctx, 'dj-decks', { numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2] })
    this.decks.port.onmessage = (e) => this.onStatus(e.data)
    this.ch = [new Channel(ctx, 0), new Channel(ctx, 1)]
    // 3 dB of headroom, so two full-level decks can overlap without leaning on the limiter.
    const sum = new GainNode(ctx, { gain: 0.7 })
    this.masterFx = fxNode(ctx, 2)
    this.limiter = new AudioWorkletNode(ctx, 'dj-master', { numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [2] })
    this.limiter.port.onmessage = (e: MessageEvent<{ peak: number[]; reduction: number }>) => {
      const p = e.data.peak
      this.levels = { master: [p[0], p[1]], ch: [[p[2], p[3]], [p[4], p[5]]], reduction: e.data.reduction }
    }
    this.volume = ctx.createGain()
    this.cueBus = ctx.createGain()
    this.ch.forEach((c, i) => {
      this.decks.connect(c.trim, i)
      c.fx.connect(sum)
      c.cue.connect(this.cueBus)
      c.pre.connect(this.limiter, 0, i + 1)
    })
    this.samplerBus = ctx.createGain()
    this.samplerCue = new GainNode(ctx, { gain: 0 })
    this.samplerBus.connect(sum)
    this.samplerBus.connect(this.samplerCue).connect(this.cueBus)
    sum.connect(this.masterFx).connect(this.limiter, 0, 0)
    this.limiter.connect(this.volume)

    this.preview = new Preview(ctx)
    this.preview.out.connect(this.cueBus)
    this.phonesCue = ctx.createGain()
    this.phonesMaster = new GainNode(ctx, { gain: 0 })
    this.phones = ctx.createGain()
    this.cueBus.connect(this.phonesCue).connect(this.phones)
    this.limiter.connect(this.phonesMaster).connect(this.phones)

    this.router = new OutputRouter(ctx, this.volume, this.phones, this.preview.out)
    await this.router.apply('single')
    // The recorder taps the limiter, so the room volume knob doesn't change the recording.
    this.recorder = new Recorder(ctx, this.limiter)
    this.sampler = new Sampler(ctx, this.samplerBus)
  }

  /** Must be called from a tap, click or key press the first time (browser autoplay rules). */
  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume()
  }

  send(c: DeckCommand, transfer: Transferable[] = []) {
    this.decks.port.postMessage(c, transfer)
  }

  loadDeck(d: DeckId, pcm: { channels: Int16Array[]; gain: number }, grid: Grid | null) {
    this.send({ t: 'load', d, ...pcm, grid }, pcm.channels.map((c) => c.buffer as ArrayBuffer))
  }

  private grabs = new Map<number, (p: { channels: Int16Array[]; gain: number }) => void>()
  private grabId = 0
  /** A copy of part of the track on a deck, straight from the audio thread. Times are in seconds. */
  grab(d: DeckId, start: number, len: number): Promise<{ channels: Int16Array[]; gain: number }> {
    return new Promise((ok) => {
      this.grabs.set(++this.grabId, ok)
      this.decks.port.postMessage({ t: 'grab', id: this.grabId, d, start, len })
    })
  }

  private onStatus(m: { t: string; time: number; decks: [DeckStatus, DeckStatus]; leader: DeckId; id?: number; channels?: Int16Array[]; gain?: number }) {
    if (m.t === 'grab') {
      this.grabs.get(m.id!)?.({ channels: m.channels!, gain: m.gain! })
      this.grabs.delete(m.id!)
    }
    if (m.t !== 'status') return
    const off = m.time - performance.now() / 1000
    // Smooth out message-delivery jitter so the waveform scrolls evenly.
    this.clockOffset = Number.isNaN(this.clockOffset) || Math.abs(off - this.clockOffset) > 0.1 ? off : this.clockOffset + (off - this.clockOffset) * 0.05
    this.statusTime = m.time
    this.leader = m.leader
    const old = this.status
    this.status = m.decks
    for (const d of [0, 1] as const) {
      const a = old[d]
      const b = m.decks[d]
      if (
        a.playing !== b.playing || a.loaded !== b.loaded || a.loopOn !== b.loopOn || a.loopStart !== b.loopStart || a.loopEnd !== b.loopEnd ||
        a.synced !== b.synced || a.tempo !== b.tempo || a.scratching !== b.scratching || Number.isNaN(a.slipPos) !== Number.isNaN(b.slipPos)
      )
        this.onDeckChange(d, b, a)
    }
    this.onTick()
  }

  get latency() {
    const l = this.ctx.outputLatency || this.ctx.baseLatency || 0
    return l < 0.5 ? l : 0
  }

  /** Position currently coming out of the speakers, in seconds, interpolated between status messages. */
  position(d: DeckId, slip = false): number {
    const s = this.status[d]
    const base = slip && !Number.isNaN(s.slipPos) ? s.slipPos : s.pos
    if (!s.rate || this.ctx.state !== 'running') return base
    const dt = performance.now() / 1000 + this.clockOffset - this.statusTime
    let p = base + (slip ? s.tempo : s.rate) * (Math.min(0.15, Math.max(-0.05, dt)) - this.latency)
    if (!slip && s.loopOn && base >= s.loopStart && base < s.loopEnd) {
      const len = s.loopEnd - s.loopStart
      p = s.loopStart + ((((p - s.loopStart) % len) + len) % len)
    }
    return p
  }

  /** Track position being rendered at the audio clock's current time, for scheduling sounds against a deck. */
  renderPosition(d: DeckId): number {
    const s = this.status[d]
    return s.pos + s.rate * Math.min(0.25, Math.max(0, this.ctx.currentTime - this.statusTime))
  }

  // ---- mixer ---------------------------------------------------------------------------------

  private set(p: AudioParam, v: number, tc = 0.006) {
    p.setTargetAtTime(v, this.ctx.currentTime, tc)
  }
  setTrim(d: DeckId, k: number) {
    this.set(this.ch[d].trim.gain, dbToGain(trimDb(k)))
  }
  setEq(d: DeckId, band: number, k: number) {
    this.set(this.ch[d].eq.bands[band].gain, eqGain(k))
  }
  setFilter(d: DeckId, k: number, resonance: number) {
    const c = this.ch[d]
    const { lp, hp } = filterFreqs(k, this.ctx.sampleRate / 2)
    const active = Math.abs(k) >= 0.02
    c.lp.forEach((f, i) => {
      this.set(f.frequency, lp, 0.012)
      this.set(f.Q, i === 0 && active && k < 0 ? resonance * 14 : -3.0103)
    })
    c.hp.forEach((f, i) => {
      this.set(f.frequency, hp, 0.012)
      this.set(f.Q, i === 0 && active && k > 0 ? resonance * 14 : -3.0103)
    })
  }
  setFader(d: DeckId, v: number) {
    this.set(this.ch[d].fader.gain, faderGain(v), 0.004)
  }
  setCrossfader(x: number, curve: number) {
    const g = crossfade(x, curve)
    this.set(this.ch[0].xf.gain, g[0], 0.002)
    this.set(this.ch[1].xf.gain, g[1], 0.002)
  }
  setMaster(v: number) {
    this.set(this.volume.gain, faderGain(v))
  }
  setCue(d: DeckId, on: boolean) {
    this.set(this.ch[d].cue.gain, on ? 1 : 0)
  }
  setSamplerCue(on: boolean) {
    this.set(this.samplerCue.gain, on ? 1 : 0)
  }
  setSamplerVolume(v: number) {
    this.set(this.samplerBus.gain, faderGain(v))
  }
  setCueMix(m: number) {
    const [c, s] = cueMixGains(m)
    this.set(this.phonesCue.gain, c)
    this.set(this.phonesMaster.gain, s)
  }
  setPhones(v: number) {
    this.set(this.phones.gain, faderGain(v) * 1.5)
  }
  setRack(rack: DeckId, units: Record<FxId, FxUnit>) {
    for (const n of [this.ch[0].fx, this.ch[1].fx, this.masterFx]) n.port.postMessage({ rack, units })
  }
  setFx(units: Record<FxId, FxUnit>, order: readonly FxId[]) {
    for (const n of [this.ch[0].fx, this.ch[1].fx, this.masterFx]) n.port.postMessage({ units, order })
  }
}
