import { DeckBank, type BeatClock, type DeckCommand } from '../dsp/deckbank'
import { FxChain, type Tempo } from '../dsp/fx'
import type { FxId, FxUnit } from '../dsp/fxdefs'
import { Limiter } from '../dsp/limiter'

declare const sampleRate: number
declare const currentTime: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, ctor: unknown): void

/** All processors in one AudioContext share this scope, so effects can read the decks' live beat position. */
const shared = globalThis as unknown as { djClock?: BeatClock }

const REPORT_EVERY = 6 // blocks between status messages, about 60 per second

class DecksProcessor extends AudioWorkletProcessor {
  private bank = new DeckBank(sampleRate)
  private n = 0
  constructor() {
    super()
    shared.djClock = this.bank.clock
    this.port.onmessage = (e: MessageEvent<DeckCommand | { t: 'grab'; id: number; d: 0 | 1; start: number; len: number }>) => {
      if (e.data.t === 'grab') {
        // Hand back a copy of part of the track, for the sampler.
        const { id, d, start, len } = e.data
        const p = this.bank.decks[d].pcm
        const a = Math.max(0, Math.round(start * sampleRate))
        const channels = p ? p.channels.map((c) => c.slice(a, a + Math.round(len * sampleRate))) : []
        return this.port.postMessage({ t: 'grab', id, channels, gain: p?.gain ?? 1 }, [...new Set(channels.map((c) => c.buffer))])
      }
      this.bank.handle(e.data)
      if (this.bank.retired.length) {
        const b = [...new Set(this.bank.retired.map((c) => c.buffer))]
        this.bank.retired = []
        this.port.postMessage({ t: 'retired', b }, b as Transferable[])
      }
    }
  }
  process(_in: Float32Array[][], out: Float32Array[][]) {
    const frames = out[0][0].length
    this.bank.process(out, frames)
    if (++this.n >= REPORT_EVERY) {
      this.n = 0
      this.port.postMessage({ t: 'status', time: currentTime + frames / sampleRate, decks: this.bank.status(), leader: this.bank.clock.leader })
    }
    return true
  }
}

class FxProcessor extends AudioWorkletProcessor {
  private chain: FxChain
  /** the two three-effect racks */
  private racks: [FxChain, FxChain]
  private dest: 0 | 1 | 2
  private tempo: Tempo = { bpm: 120, beat: 0, running: false }
  constructor(opt: { processorOptions: { dest: 0 | 1 | 2 } }) {
    super()
    this.dest = opt.processorOptions.dest
    this.chain = new FxChain(sampleRate, this.dest)
    this.racks = [new FxChain(sampleRate, this.dest), new FxChain(sampleRate, this.dest)]
    this.port.onmessage = (e: MessageEvent<{ units: Record<FxId, FxUnit>; order: FxId[] } | { rack: 0 | 1; units: Record<FxId, FxUnit> }>) => {
      if ('rack' in e.data) return void (this.racks[e.data.rack].units = e.data.units)
      this.chain.units = e.data.units
      this.chain.order = e.data.order
    }
  }
  process(inp: Float32Array[][], out: Float32Array[][]) {
    const [L, R] = out[0]
    const src = inp[0]
    if (src.length) {
      L.set(src[0])
      R.set(src[1] ?? src[0])
    }
    const c = shared.djClock
    if (c) {
      const i = this.dest === 2 ? c.leader : this.dest
      this.tempo.bpm = Math.min(400, Math.max(30, c.bpm[i]))
      this.tempo.beat = c.beat[i]
      this.tempo.running = c.running[i]
    }
    this.racks[0].process(L, R, L.length, this.tempo)
    this.racks[1].process(L, R, L.length, this.tempo)
    this.chain.process(L, R, L.length, this.tempo)
    return true
  }
}

/** Limits the master and measures levels. Inputs: 0 master, 1 channel A, 2 channel B. */
class MasterProcessor extends AudioWorkletProcessor {
  private lim = new Limiter(sampleRate)
  private peak = new Float32Array(6)
  private low = 1
  private n = 0
  process(inp: Float32Array[][], out: Float32Array[][]) {
    const [L, R] = out[0]
    for (let k = 0; k < 3; k++) {
      const src = inp[k]
      for (let c = 0; c < 2; c++) {
        const d = src[c] ?? src[0]
        if (!d) continue
        let p = this.peak[k * 2 + c]
        for (let i = 0; i < d.length; i++) {
          const v = d[i] < 0 ? -d[i] : d[i]
          if (v > p) p = v
        }
        this.peak[k * 2 + c] = p
      }
    }
    if (inp[0].length) {
      L.set(inp[0][0])
      R.set(inp[0][1] ?? inp[0][0])
    }
    this.lim.process(L, R, L.length)
    this.low = Math.min(this.low, this.lim.reduction)
    if (++this.n >= 8) {
      this.port.postMessage({ peak: Array.from(this.peak), reduction: this.low })
      this.peak.fill(0)
      this.low = 1
      this.n = 0
    }
    return true
  }
}

/** Copies its input to the main thread as 16-bit blocks for WAV recording. Outputs silence. */
class CaptureProcessor extends AudioWorkletProcessor {
  private on = false
  private buf = new Int16Array(8192)
  private i = 0
  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<'start' | 'pause' | 'stop'>) => {
      this.on = e.data === 'start'
      if (e.data !== 'start') this.flush()
      if (e.data === 'stop') this.port.postMessage('done')
    }
  }
  private flush() {
    if (!this.i) return
    const b = this.buf.slice(0, this.i)
    this.port.postMessage(b, [b.buffer])
    this.i = 0
  }
  process(inp: Float32Array[][]) {
    if (!this.on) return true
    const src = inp[0]
    const n = 128
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 2; c++) {
        const v = src.length ? (src[c] ?? src[0])[i] : 0
        this.buf[this.i++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
      }
      if (this.i >= this.buf.length) this.flush()
    }
    return true
  }
}

registerProcessor('dj-decks', DecksProcessor)
registerProcessor('dj-fx', FxProcessor)
registerProcessor('dj-master', MasterProcessor)
registerProcessor('dj-capture', CaptureProcessor)
