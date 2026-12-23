import type { Pcm } from './deck'

/**
 * WSOLA time-stretcher used for key lock. The deck moves a nominal playhead at the tempo rate; this class
 * plays overlapping grains at original pitch that follow it. Each new grain is nudged within +/-SEARCH
 * samples to the spot whose waveform best continues the previous grain, which is what avoids phasing.
 * Reading the grains faster or slower than 1 changes the pitch without changing the tempo.
 */
const HOP = 1024
const SEARCH = 440
const COARSE = 4
const STRIDE = 4
const M = HOP / STRIDE
const MAX_RATE = 3

export class Stretcher {
  private cur = 0
  private prev = NaN
  private k = 0
  /** how fast grains are read: 1 is the original pitch, 2 an octave up. Takes effect from the next grain. */
  rate = 1
  private r = 1
  private prevR = 1
  private tmp = new Float32Array(2)
  private ref = new Float32Array(M)
  private cand = new Float32Array(HOP * MAX_RATE + 2 * SEARCH + 16)
  private fade = new Float32Array(HOP)

  constructor() {
    for (let i = 0; i < HOP; i++) this.fade[i] = Math.sin(((i + 0.5) / HOP) * Math.PI * 0.5) ** 2
  }

  /** Start fresh at `pos`: the first grain plays at full level from exactly there. */
  reset(pos: number) {
    this.cur = Math.round(pos)
    this.prev = NaN
    this.k = 0
    this.r = Math.min(MAX_RATE, this.rate)
  }

  /** Source frame being heard right now (used to fade the old position out on jumps). */
  get readPos() {
    return this.cur + this.k * this.r
  }

  next(pcm: Pcm, pos: number, wrap: (frame: number) => number, out: Float32Array) {
    if (this.k >= HOP) this.advance(pcm, pos, wrap)
    const k = this.k++
    const w = Number.isNaN(this.prev) ? 1 : this.fade[k]
    if (this.r !== 1 || (w < 1 && this.prevR !== 1)) {
      pcm.read(wrap(this.cur + k * this.r), out)
      if (w === 1) return
      pcm.read(wrap(this.prev + (HOP + k) * this.prevR), this.tmp)
      out[0] = out[0] * w + this.tmp[0] * (1 - w)
      out[1] = out[1] * w + this.tmp[1] * (1 - w)
      return
    }
    const a = Math.round(wrap(this.cur + k))
    let l = pcm.at(0, a) * w
    let r = pcm.at(1, a) * w
    if (w < 1) {
      const b = Math.round(wrap(this.prev + HOP + k))
      l += pcm.at(0, b) * (1 - w)
      r += pcm.at(1, b) * (1 - w)
    }
    out[0] = l
    out[1] = r
  }

  private advance(pcm: Pcm, pos: number, wrap: (f: number) => number) {
    const ideal = Math.round(pos)
    const cont = this.cur + HOP * this.r
    const r = Math.min(MAX_RATE, this.rate)
    const { ref, cand } = this
    let refE = 1e-9
    for (let j = 0; j < M; j++) {
      const f = Math.round(wrap(cont + j * STRIDE * r))
      refE += (ref[j] = pcm.at(0, f) + pcm.at(1, f)) ** 2
    }
    const n = Math.ceil(HOP * r) + 2 * SEARCH + 8
    const base = ideal - SEARCH - 4
    for (let j = 0; j < n; j++) {
      const f = Math.round(wrap(base + j))
      cand[j] = pcm.at(0, f) + pcm.at(1, f)
    }
    let best = 0
    let bestScore = -Infinity
    const score = (d: number) => {
      let dot = 0
      let e = 1e-9
      const o = d + SEARCH + 4
      for (let j = 0, q = o; j < M; j++, q += STRIDE * r) {
        const c = cand[Math.round(q)]
        dot += c * ref[j]
        e += c * c
      }
      // Prefer small shifts so drum hits stay on the beat.
      return dot / Math.sqrt(e * refE) - (0.15 * Math.abs(d)) / SEARCH
    }
    for (let d = -SEARCH; d <= SEARCH; d += COARSE) {
      const s = score(d)
      if (s > bestScore) (bestScore = s), (best = d)
    }
    const c = best
    for (let d = Math.max(-SEARCH, c - 3); d <= Math.min(SEARCH, c + 3); d++) {
      const s = score(d)
      if (s > bestScore) (bestScore = s), (best = d)
    }
    this.prev = this.cur
    this.prevR = this.r
    this.r = r
    this.cur = ideal + best
    this.k = 0
  }
}
