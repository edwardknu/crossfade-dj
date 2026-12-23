import { crushBits, crushHold, cutoffHz, expMap, FX_IDS, reverbDecay, type FxId, type FxUnit } from './fxdefs'

export interface Tempo {
  bpm: number
  /** beat position at the start of the block; keeps sweeps locked to the track */
  beat: number
  running: boolean
}

/** One effect. `process` receives the dry input and writes only its wet output. */
interface Effect {
  /** seconds the effect may ring on after its input stops */
  tail(u: FxUnit, bpm: number): number
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit, t: Tempo): void
  reset(): void
}

const TAU = Math.PI * 2
const smooth = (sr: number, sec: number) => 1 - Math.exp(-1 / (sec * sr))
/** Gentle saturation that keeps feedback loops from running away. */
const sat = (x: number) => (x > 1 || x < -1 ? Math.sign(x) * (1 + Math.tanh(Math.abs(x) - 1)) : x)

/** Delay line whose time glides for tiny tempo changes and crossfades for big ones (no pitch zips). */
class Line {
  private buf: Float32Array
  private w = 0
  private cur = 0
  private next = 0
  private x = 1
  constructor(private max: number) {
    this.buf = new Float32Array(max)
  }
  setTime(samples: number) {
    const t = Math.min(this.max - 4, Math.max(1, samples))
    if (this.cur === 0) this.cur = this.next = t
    else if (Math.abs(t - this.next) > this.next * 0.01) {
      if (this.x >= 1) {
        this.cur = this.next
        this.next = t
        this.x = 0
      }
    } else this.next += (t - this.next) * 0.02
    if (this.x >= 1) this.cur = this.next
  }
  read(): number {
    const b = this.tap(this.next)
    if (this.x >= 1) return b
    const a = this.tap(this.cur)
    const v = a + (b - a) * this.x
    this.x += 1 / 1500
    return v
  }
  tap(d: number): number {
    let p = this.w - d
    if (p < 0) p += this.max
    const i = Math.floor(p)
    const f = p - i
    const a = this.buf[i % this.max]
    return a + (this.buf[(i + 1) % this.max] - a) * f
  }
  write(v: number) {
    this.buf[this.w] = Math.abs(v) < 1e-15 ? 0 : v
    if (++this.w >= this.max) this.w = 0
  }
  clear() {
    this.buf.fill(0)
    this.cur = this.next = 0
    this.x = 1
  }
}

const ringTime = (feedback: number, delaySec: number) => (delaySec * Math.log(0.001)) / Math.log(Math.max(0.02, feedback)) + delaySec

class Echo implements Effect {
  private a: Line
  private b: Line
  private lpL = 0
  private lpR = 0
  constructor(private sr: number, private pingPong: boolean) {
    this.a = new Line(Math.ceil(sr * 4.5))
    this.b = new Line(Math.ceil(sr * 4.5))
  }
  private fb = (u: FxUnit) => u.params[0] * 0.94
  tail(u: FxUnit, bpm: number) {
    return ringTime(this.fb(u), (u.div * 60) / bpm) * (this.pingPong ? 2 : 1)
  }
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit, t: Tempo) {
    const d = ((u.div * 60) / t.bpm) * this.sr
    this.a.setTime(d)
    this.b.setTime(d)
    const fb = this.fb(u)
    if (this.pingPong) {
      const width = u.params[1]
      for (let i = 0; i < n; i++) {
        const l = this.a.read()
        const r = this.b.read()
        const m = (inL[i] + inR[i]) * 0.5
        this.a.write(sat(m + r * fb))
        this.b.write(sat(l * (fb > 0 ? 1 : 0)))
        const mid = (l + r) * 0.5
        outL[i] = mid + (l - mid) * width
        outR[i] = mid + (r - mid) * width
      }
    } else {
      const k = 1 - Math.exp((-TAU * expMap(u.params[1], 400, 16000)) / this.sr)
      for (let i = 0; i < n; i++) {
        const l = this.a.read()
        const r = this.b.read()
        this.lpL += (l - this.lpL) * k
        this.lpR += (r - this.lpR) * k
        this.a.write(sat(inL[i] + this.lpL * fb))
        this.b.write(sat(inR[i] + this.lpR * fb))
        outL[i] = this.lpL
        outR[i] = this.lpR
      }
    }
  }
  reset() {
    this.a.clear()
    this.b.clear()
    this.lpL = this.lpR = 0
  }
}

/** Eight-line feedback delay network with an input diffuser. */
class Reverb implements Effect {
  private static LEN = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797]
  private lines: Float32Array[]
  private idx = new Int32Array(8)
  private lp = new Float32Array(8)
  private s = new Float32Array(8)
  private diff: { b: Float32Array; i: number }[]
  private hpL = 0
  private hpR = 0
  constructor(private sr: number) {
    const k = (sr / 44100) * 1.25
    this.lines = Reverb.LEN.map((l) => new Float32Array(Math.round(l * k)))
    this.diff = [142, 379, 107, 277].map((l) => ({ b: new Float32Array(Math.round(l * (sr / 44100))), i: 0 }))
  }
  tail(u: FxUnit) {
    return reverbDecay(u.params[0]) * 1.3
  }
  private ap(k: number, x: number) {
    const d = this.diff[k]
    const y = d.b[d.i]
    const v = x + y * 0.62
    d.b[d.i] = v
    if (++d.i >= d.b.length) d.i = 0
    return y - v * 0.62
  }
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit) {
    const { lines, idx, lp, s } = this
    const rt = reverbDecay(u.params[0])
    const g = lines.map((l) => Math.pow(10, (-3 * l.length) / (rt * this.sr)))
    const damp = 1 - Math.exp((-TAU * expMap(1 - u.params[1], 900, 16000)) / this.sr)
    const hp = 1 - Math.exp((-TAU * expMap(u.params[2], 20, 1000)) / this.sr)
    for (let i = 0; i < n; i++) {
      this.hpL += (inL[i] - this.hpL) * hp
      this.hpR += (inR[i] - this.hpR) * hp
      const a = this.ap(1, this.ap(0, inL[i] - this.hpL))
      const b = this.ap(3, this.ap(2, inR[i] - this.hpR))
      for (let k = 0; k < 8; k++) {
        lp[k] += (lines[k][idx[k]] - lp[k]) * damp
        s[k] = lp[k] * g[k]
      }
      outL[i] = (lp[0] - lp[2] + lp[4] - lp[6]) * 0.45
      outR[i] = (lp[1] - lp[3] + lp[5] - lp[7]) * 0.45
      // Fast Hadamard transform: an energy-preserving mix of all eight lines.
      for (let h = 1; h < 8; h <<= 1)
        for (let j = 0; j < 8; j += h << 1)
          for (let k = j; k < j + h; k++) {
            const p = s[k]
            const q = s[k + h]
            s[k] = p + q
            s[k + h] = p - q
          }
      for (let k = 0; k < 8; k++) {
        const v = s[k] * 0.35355339 + (k & 1 ? b : a) * 0.5
        lines[k][idx[k]] = Math.abs(v) < 1e-15 ? 0 : v
        if (++idx[k] >= lines[k].length) idx[k] = 0
      }
    }
  }
  reset() {
    for (const l of this.lines) l.fill(0)
    for (const d of this.diff) d.b.fill(0)
    this.lp.fill(0)
    this.hpL = this.hpR = 0
  }
}

/** Sine sweep locked to the track's beats while it plays, free-running at the same speed when it is not. */
class Lfo {
  private free = 0
  constructor(private sr: number) {}
  begin(u: FxUnit, t: Tempo) {
    if (t.running) this.free = t.beat / u.div
    return t.bpm / 60 / this.sr / u.div
  }
  at(i: number, inc: number) {
    return 0.5 - 0.5 * Math.cos(TAU * (this.free + i * inc))
  }
  end(n: number, inc: number) {
    this.free = (this.free + n * inc) % 1
  }
}

class Flanger implements Effect {
  private l: Line
  private r: Line
  private lfo: Lfo
  constructor(private sr: number) {
    this.l = new Line(Math.ceil(sr * 0.02))
    this.r = new Line(Math.ceil(sr * 0.02))
    this.lfo = new Lfo(sr)
  }
  tail = () => 0.1
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit, t: Tempo) {
    const inc = this.lfo.begin(u, t)
    const ms = this.sr / 1000
    const fb = u.params[1] * 0.92
    const depth = u.params[0] * 7
    for (let i = 0; i < n; i++) {
      // Exponential sweep spends more time at short delays, where the comb is most audible.
      const m = this.lfo.at(i, inc)
      const d = (0.35 + depth * m * m) * ms
      const a = this.l.tap(d)
      const b = this.r.tap(d * 1.04)
      this.l.write(sat(inL[i] + a * fb))
      this.r.write(sat(inR[i] + b * fb))
      outL[i] = (inL[i] + a) * 0.75
      outR[i] = (inR[i] + b) * 0.75
    }
    this.lfo.end(n, inc)
  }
  reset() {
    this.l.clear()
    this.r.clear()
  }
}

class Phaser implements Effect {
  private z = [new Float32Array(6), new Float32Array(6)]
  private fb = [0, 0]
  private lfo: Lfo
  constructor(private sr: number) {
    this.lfo = new Lfo(sr)
  }
  tail = () => 0.1
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit, t: Tempo) {
    const inc = this.lfo.begin(u, t)
    const fb = u.params[1] * 0.85
    let a = 0
    for (let i = 0; i < n; i++) {
      if ((i & 7) === 0) {
        const f = expMap(this.lfo.at(i, inc) * u.params[0], 220, 6000)
        const g = Math.tan((Math.PI * f) / this.sr)
        a = (g - 1) / (g + 1)
      }
      for (let c = 0; c < 2; c++) {
        const x = c ? inR[i] : inL[i]
        const z = this.z[c]
        let v = sat(x + this.fb[c] * fb)
        for (let k = 0; k < 6; k++) {
          const y = a * v + z[k]
          z[k] = v - a * y
          v = y
        }
        this.fb[c] = v
        const o = (x + v) * 0.75
        if (c) outR[i] = o
        else outL[i] = o
      }
    }
    this.lfo.end(n, inc)
  }
  reset() {
    this.z.forEach((z) => z.fill(0))
    this.fb.fill(0)
  }
}

/** Two cascaded state-variable filters (24 dB/oct); stable under fast sweeps. */
class SvFilter implements Effect {
  private z = new Float64Array(8)
  private fc = 0
  private lfo: Lfo
  private k: number
  constructor(private sr: number, private high: boolean) {
    this.lfo = new Lfo(sr)
    this.k = smooth(sr, 0.01) * 8
  }
  tail = () => 0.05
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit, t: Tempo) {
    const inc = this.lfo.begin(u, t)
    const res = 1.3 - u.params[1] * 1.15
    const z = this.z
    let g = 0
    for (let i = 0; i < n; i++) {
      if ((i & 7) === 0) {
        const sweep = (this.lfo.at(i, inc) - 0.5) * u.params[2] * (this.high ? 1 : -1)
        const f = Math.min(this.sr * 0.45, cutoffHz(Math.min(1, Math.max(0, u.params[0] + sweep))))
        this.fc = this.fc ? this.fc + (f - this.fc) * Math.min(1, this.k) : f
        g = Math.tan((Math.PI * this.fc) / this.sr)
      }
      for (let c = 0; c < 2; c++) {
        let v = c ? inR[i] : inL[i]
        for (let s = 0; s < 2; s++) {
          const o = c * 4 + s * 2
          const r = s ? 1.4142 : res
          const h = (v - (r + g) * z[o] - z[o + 1]) / (1 + r * g + g * g)
          const b = g * h + z[o]
          const l = g * b + z[o + 1]
          z[o] = g * h + b
          z[o + 1] = g * b + l
          v = this.high ? h : l
        }
        if (c) outR[i] = v
        else outL[i] = v
      }
    }
    this.lfo.end(n, inc)
  }
  reset() {
    this.z.fill(0)
    this.fc = 0
  }
}

class Crusher implements Effect {
  private hl = 0
  private hr = 0
  private c = 1
  tail = () => 0
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, u: FxUnit) {
    const q = Math.pow(2, crushBits(u.params[0]) - 1)
    const step = 1 / crushHold(u.params[1])
    for (let i = 0; i < n; i++) {
      this.c += step
      if (this.c >= 1) {
        this.c -= Math.floor(this.c)
        this.hl = Math.round(inL[i] * q) / q
        this.hr = Math.round(inR[i] * q) / q
      }
      outL[i] = this.hl
      outR[i] = this.hr
    }
  }
  reset() {
    this.hl = this.hr = 0
    this.c = 1
  }
}

const make = (id: FxId, sr: number): Effect => {
  switch (id) {
    case 'echo': return new Echo(sr, false)
    case 'delay': return new Echo(sr, true)
    case 'reverb': return new Reverb(sr)
    case 'flanger': return new Flanger(sr)
    case 'phaser': return new Phaser(sr)
    case 'hpf': return new SvFilter(sr, true)
    case 'lpf': return new SvFilter(sr, false)
    case 'crush': return new Crusher()
  }
}

/** Effects whose wet signal is added on top of the dry one, and which ring out when switched off. */
const SEND: ReadonlySet<FxId> = new Set<FxId>(['echo', 'delay', 'reverb'])

interface Slot {
  fx: Effect | null
  /** smoothed 0..1 on/off and wet level */
  on: number
  wet: number
  ring: number
}

/** The effect chain for one destination (deck 1, deck 2 or master). Runs units in the user's order. */
export class FxChain {
  units: Record<FxId, FxUnit> | null = null
  order: readonly FxId[] = FX_IDS
  private slots = Object.fromEntries(FX_IDS.map((id) => [id, { fx: null, on: 0, wet: 0, ring: 0 }])) as unknown as Record<FxId, Slot>
  private il: Float32Array
  private ir: Float32Array
  private wl: Float32Array
  private wr: Float32Array
  private k: number

  constructor(private sr: number, private dest: 0 | 1 | 2, block = 128) {
    this.il = new Float32Array(block)
    this.ir = new Float32Array(block)
    this.wl = new Float32Array(block)
    this.wr = new Float32Array(block)
    this.k = smooth(sr, 0.008)
  }

  /** Processes L/R in place. */
  process(L: Float32Array, R: Float32Array, n: number, t: Tempo) {
    if (!this.units) return
    const { il, ir, wl, wr, k } = this
    for (const id of this.order) {
      const u = this.units[id]
      const s = this.slots[id]
      const active = u.on && u.to[this.dest]
      if (!active && s.on < 1e-4 && s.ring <= 0) {
        if (s.fx && s.wet >= 0) {
          s.fx.reset()
          s.wet = -1 // asleep and clean
        }
        s.on = 0
        continue
      }
      if (!s.fx) s.fx = make(id, this.sr)
      if (s.wet < 0 || s.on === 0) s.wet = u.wet
      const send = SEND.has(id)
      const target = active ? 1 : 0
      if (active) s.ring = s.fx.tail(u, t.bpm) * this.sr
      else s.ring -= n

      if (send) {
        let on = s.on
        for (let i = 0; i < n; i++) {
          on += (target - on) * k
          il[i] = L[i] * on
          ir[i] = R[i] * on
        }
        s.fx.process(il, ir, wl, wr, n, u, t)
        for (let i = 0; i < n; i++) {
          s.on += (target - s.on) * k
          s.wet += (u.wet - s.wet) * k
          // Up to halfway the dry stays full; past it the dry fades until only the effect is left.
          const dry = 1 - s.on * Math.max(0, 2 * s.wet - 1)
          const wet = Math.min(1, 2 * s.wet)
          L[i] = L[i] * dry + wl[i] * wet
          R[i] = R[i] * dry + wr[i] * wet
        }
      } else {
        s.fx.process(L, R, wl, wr, n, u, t)
        for (let i = 0; i < n; i++) {
          s.on += (target - s.on) * k
          s.wet += (u.wet - s.wet) * k
          const m = s.on * s.wet
          L[i] += (wl[i] - L[i]) * m
          R[i] += (wr[i] - R[i]) * m
        }
      }
    }
  }
}
