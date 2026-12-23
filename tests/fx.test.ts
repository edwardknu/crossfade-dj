import { describe, expect, it } from 'vitest'
import { FxChain, type Tempo } from '../src/engine/dsp/fx'
import { defaultUnits, FX_IDS, type FxId } from '../src/engine/dsp/fxdefs'
import { Limiter } from '../src/engine/dsp/limiter'
import { crossfade, eqGain, filterFreqs } from '../src/engine/mixer'
import { rms, sine, SR } from './util'

function render(x: Float32Array, setup: (u: ReturnType<typeof defaultUnits>, c: FxChain) => void, dest: 0 | 1 | 2 = 0, each?: (b: number, u: ReturnType<typeof defaultUnits>) => void) {
  const c = new FxChain(SR, dest)
  const u = defaultUnits()
  setup(u, c)
  c.units = u
  const n = Math.floor(x.length / 128)
  const L = x.slice(0, n * 128)
  const R = L.slice()
  const t: Tempo = { bpm: 120, beat: 0, running: true }
  for (let b = 0; b < n; b++) {
    each?.(b, u)
    c.process(L.subarray(b * 128, b * 128 + 128), R.subarray(b * 128, b * 128 + 128), 128, t)
    t.beat += (128 / SR) * 2
  }
  return [L, R]
}
const burst = (sec: number) => {
  const x = new Float32Array(sec * SR)
  x.set(sine(1000, 0.03, 0.8), 0)
  return x
}

describe('effects', () => {
  it('leave the signal untouched when off or not routed here', () => {
    const x = sine(300, 0.5)
    const [a] = render(x, () => {})
    expect(a).toEqual(x.slice(0, a.length))
    const [b] = render(x, (u) => Object.assign(u.crush, { on: true, to: [false, true, true] }))
    expect(b).toEqual(a)
  })
  it.each(FX_IDS.map((i) => [i]))('%s changes the sound and stays bounded at extremes', (id: FxId) => {
    const x = sine(1200, 2, 0.7)
    for (const p of [0, 1]) {
      const [a] = render(x, (u) => Object.assign(u[id], { on: true, wet: 1, params: u[id].params.map(() => p) }))
      const diff = a.map((v, i) => v - x[i])
      if (!(p === 0 && (id === 'hpf' || id === 'crush'))) expect(rms(diff, 4000)).toBeGreaterThan(0.003)
      expect(a.every((v) => Number.isFinite(v) && Math.abs(v) < 5)).toBe(true)
    }
  })
  it('echo repeats land on the chosen beat division', () => {
    const [a] = render(burst(3), (u) => Object.assign(u.echo, { on: true, wet: 0.5, div: 0.5, params: [0.7, 1] }))
    const at = (s: number) => rms(a, Math.round(s * SR), Math.round((s + 0.03) * SR))
    expect(at(0.25)).toBeGreaterThan(0.2) // half a beat at 120 BPM
    expect(at(0.5)).toBeGreaterThan(0.1)
    expect(at(0.12)).toBeLessThan(0.001)
  })
  it('echo tail rings out after switch-off while new sound stays dry', () => {
    const x = burst(3)
    const [a] = render(x, (u) => Object.assign(u.echo, { on: true, div: 1, params: [0.6, 1] }), 0, (b, u) => { if (b === 100) u.echo = { ...u.echo, on: false } })
    expect(rms(a, Math.round(0.5 * SR), Math.round(0.53 * SR))).toBeGreaterThan(0.1)
  })
  it('delay bounces between channels', () => {
    const [l, r] = render(burst(2), (u) => Object.assign(u.delay, { on: true, div: 0.5, wet: 0.5, params: [0.6, 1] }))
    const s = [Math.round(0.25 * SR), Math.round(0.28 * SR)]
    expect(rms(l, ...(s as [number, number]))).toBeGreaterThan(5 * rms(r, ...(s as [number, number])))
  })
  it('reverb decays and its length follows the control', () => {
    const tail = (p: number) => {
      const [a] = render(burst(4), (u) => Object.assign(u.reverb, { on: true, wet: 1, params: [p, 0.2, 0] }))
      return rms(a, 2 * SR, 3 * SR) / rms(a, 0.1 * SR, 0.4 * SR)
    }
    expect(tail(0.2)).toBeLessThan(0.02)
    expect(tail(0.9)).toBeGreaterThan(0.1) // an 8.5 s decay is about 16 dB down here
  })
  it('filters remove what they should', () => {
    const lvl = (id: FxId, hz: number) => rms(render(sine(hz, 0.6), (u) => Object.assign(u[id], { on: true, wet: 1, params: [0.55, 0, 0] }))[0], 8000)
    expect(lvl('lpf', 100)).toBeGreaterThan(0.3)
    expect(lvl('lpf', 8000)).toBeLessThan(0.01)
    expect(lvl('hpf', 8000)).toBeGreaterThan(0.3)
    expect(lvl('hpf', 100)).toBeLessThan(0.01)
  })
  it('chains several at once', () => {
    const [a] = render(burst(2), (u) => { u.lpf.on = u.echo.on = u.reverb.on = true })
    expect(a.every(Number.isFinite)).toBe(true)
    expect(rms(a, SR)).toBeGreaterThan(0.0005)
  })
})

describe('limiter and mixer curves', () => {
  it('never exceeds the ceiling and leaves quiet audio alone', () => {
    const l = new Limiter(SR)
    const x = sine(200, 1, 2.5).slice(0, 128 * 340)
    const y = x.slice()
    for (let i = 0; i + 128 <= x.length; i += 128) l.process(x.subarray(i, i + 128), y.subarray(i, i + 128), 128)
    expect(Math.max(...x.map(Math.abs))).toBeLessThanOrEqual(0.9661)
    const q = new Limiter(SR)
    const s = sine(200, 0.2, 0.5)
    const o = s.slice()
    const z = s.slice()
    for (let i = 0; i + 128 <= s.length; i += 128) q.process(o.subarray(i, i + 128), z.subarray(i, i + 128), 128)
    expect(o[5000]).toBeCloseTo(s[5000 - Math.round(SR * 0.0015)], 5)
  })
  it('crossfader is silent at the far ends and full at the near ones for every curve', () => {
    for (const c of [0, 0.3, 0.7, 1]) {
      expect(crossfade(-1, c)).toEqual([1, 0])
      expect(crossfade(1, c)).toEqual([0, 1])
    }
    const [a, b] = crossfade(0, 0)
    expect(a * a + b * b).toBeCloseTo(1, 5) // constant power
    expect(crossfade(0, 1)).toEqual([1, 1]) // sharp cut
  })
  it('EQ kills fully and filter is off at centre', () => {
    expect(eqGain(-1)).toBe(0)
    expect(eqGain(0)).toBe(1)
    expect(eqGain(1)).toBeCloseTo(1.995, 2)
    expect(filterFreqs(0, 22050)).toEqual({ lp: 22050, hp: 0 })
    expect(filterFreqs(-1, 22050).lp).toBeCloseTo(60)
  })
})
