import { describe, expect, it } from 'vitest'
import { FxChain } from '../src/engine/dsp/fx'
import { FX_IDS } from '../src/engine/dsp/fxdefs'
import { defaultRack, rackUnits } from '../src/engine/dsp/rack'
import { renderPart } from '../src/engine/part'
import { suggest } from '../src/library/query'
import type { Track } from '../src/library/types'
import { clicks, load, makeBank, maxStep, onsets, pitch, rms, sine, SR, toPcm } from './util'

const G = { bpm: 120, anchor: 0 }
const semis = (hz: number, ref: number) => 12 * Math.log2(hz / ref)

describe('TonePlay', () => {
  it('changes the note by exact semitones and leaves the speed alone', () => {
    for (const lock of [true, false]) for (const tempo of [1, 1.06]) for (const n of [1, 2, 3, -1, -2, -3, -4]) {
      const { bank, run } = makeBank()
      load(bank, 0, sine(440, 6), G)
      bank.handle({ t: 'opt', d: 0, key: 'keylock', on: lock })
      bank.handle({ t: 'tempo', d: 0, v: tempo })
      bank.handle({ t: 'tone', d: 0, v: n, pos: 0.5 })
      const [a] = run(2)
      expect(Math.abs(semis(pitch(a, 8000, 80000), 440 * (lock ? 1 : tempo)) - n)).toBeLessThan(0.05)
      expect(bank.decks[0].seconds).toBeCloseTo(0.5 + 2 * tempo, 2)
      expect(maxStep(a)).toBeLessThan(0.06)
      expect(rms(a, 5000)).toBeGreaterThan(0.33)
    }
  })
  it('goes back to the exact original, and drum hits stay on the beat', () => {
    const { bank, run } = makeBank()
    load(bank, 0, clicks(120, 20), G)
    bank.handle({ t: 'tone', d: 0, v: 3, pos: 0 })
    const err = onsets(run(8)[0]).map((t) => Math.abs(t / 0.5 - Math.round(t / 0.5)) * 0.5)
    expect(Math.max(...err)).toBeLessThan(0.013)
    const x = sine(440, 4)
    load(bank, 0, x, G)
    bank.handle({ t: 'tone', d: 0, v: 0, pos: 0 })
    const [a] = run(1)
    for (let i = 300; i < 20000; i += 97) expect(a[i]).toBeCloseTo(x[i], 4)
  })
})

describe('slices on a paused deck', () => {
  it('repeats only that slice, then stops where the deck was', () => {
    const { bank, run } = makeBank()
    const x = new Float32Array(SR * 6)
    for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * (i < 2.5 * SR ? 400 : 900) * i) / SR)
    load(bank, 0, x, G)
    bank.handle({ t: 'seek', d: 0, pos: 1 })
    bank.handle({ t: 'slice', d: 0, start: 2, len: 0.5 })
    const [a] = run(3)
    expect(pitch(a, 70000, 85000)).toBeCloseTo(400, -1) // never runs on into the 900 Hz part
    bank.handle({ t: 'heldEnd', d: 0 })
    const [b] = run(0.5)
    expect(rms(b, 2000)).toBe(0)
    expect(bank.decks[0].playing).toBe(false)
    expect(bank.decks[0].seconds).toBeCloseTo(1, 6)
    expect(bank.decks[0].loopOn).toBe(false)
  })
})

describe('sampling part of a song', () => {
  it('sounds as it did in the mix: speed, note, level and length', () => {
    const [L, R] = renderPart(toPcm([sine(440, 2), sine(440, 2)]), 1, SR, { tempo: 1.05, keylock: true, semitones: 2, gain: 1 })
    expect(L.length / SR).toBeCloseTo(2 / 1.05, 3)
    expect(semis(pitch(L, 5000, 70000), 440)).toBeCloseTo(2, 1)
    expect(rms(R, 5000, 70000)).toBeGreaterThan(0.33)
    expect(Math.abs(L[L.length - 1])).toBeLessThan(0.001)
    const loud = renderPart(toPcm([sine(440, 1, 0.9)]), 1, SR, { tempo: 1, keylock: true, semitones: 0, gain: 4 })[0]
    expect(Math.max(...loud.subarray(0, 40000))).toBeLessThanOrEqual(1)
  })
})

describe('effects rack', () => {
  it('only the chosen effects sound, following DEPTH and BEAT', () => {
    const r = defaultRack()
    expect(FX_IDS.some((id) => rackUnits(r)[id].on)).toBe(false)
    const on = rackUnits({ ...r, on: true, depth: 0.8, slots: r.slots.map((x) => ({ ...x, p: 0 })) })
    expect(FX_IDS.filter((id) => on[id].on)).toEqual(['echo'])
    expect([on.echo.wet, on.echo.div]).toEqual([0.8, 0.125])
    expect(rackUnits({ ...r, on: true, slots: r.slots.map((x) => ({ ...x, p: 1 })) }).echo.div).toBe(4)
  })
  it('every effect in the rack changes the sound, and BEAT changes it again', () => {
    const out = (id: (typeof FX_IDS)[number], on: boolean, beat: number) => {
      const c = new FxChain(SR, 0)
      c.units = rackUnits({ on, depth: 0.7, beat, to: [true, false, false], slots: [{ id, on: true, p: beat }, { id: 'echo', on: false, p: beat }, { id: 'delay', on: false, p: beat }] })
      const x = new Float32Array(SR * 2)
      for (let i = 0; i < x.length; i++) x[i] = 0.2 * (Math.sin(i * 0.02) + Math.sin(i * 0.3) + Math.sin(i * 1.1)) * ((i / 22050) % 1 < 0.2 ? 1 : 0)
      for (let i = 0; i + 128 <= x.length; i += 128) c.process(x.subarray(i, i + 128), new Float32Array(128), 128, { bpm: 120, beat: i / 22050, running: true })
      return x
    }
    const diff = (a: Float32Array, b: Float32Array) => rms(a.map((v, i) => v - b[i]))
    for (const id of FX_IDS) {
      const wet = out(id, true, 0.25)
      expect(diff(wet, out(id, false, 0.25)), id).toBeGreaterThan(0.005)
      expect(diff(wet, out(id, true, 0.75)), id + ' beat').toBeGreaterThan(0.002)
    }
  })
})

it('the assistant puts songs that fit first and leaves out the rest', () => {
  const t = (id: string, bpm: number | null, key: number | null) => ({ id, bpm, key, source: 'copy' }) as Track
  const all = [t('ref', 124, 0), t('far', 140, 0), t('clash', 124, 6), t('fits', 126, 0), t('half', 62, 0), t('none', null, 0)]
  expect(suggest(all, all[0]).map((x) => x.id)).toEqual(['half', 'fits', 'clash'])
  expect(suggest(all, undefined)).toEqual([])
})
