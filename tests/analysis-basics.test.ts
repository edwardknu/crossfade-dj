import { describe, expect, it } from 'vitest'
import { detectBpm } from '../src/analysis/bpm'
import { camelot, detectKey, keyName, keysCompatible, parseKey } from '../src/analysis/key'
import { buildWaveform, COLS } from '../src/analysis/waveform'
import { clicks, sine, SR } from './util'

describe('analysis basics', () => {
  it('finds plain click tempos', () => {
    for (const bpm of [90, 120, 127.5, 150]) expect(detectBpm(clicks(bpm, 40, 0.1), SR)!.bpm).toBeCloseTo(bpm, 1)
  })
  it('respects a chosen tempo range', () => {
    const x = clicks(170, 30)
    expect(detectBpm(x, SR, { min: 60, max: 115 })!.bpm).toBeCloseTo(85, 1)
    expect(detectBpm(x, SR, { min: 98, max: 195 })!.bpm).toBeCloseTo(170, 1)
  })
  it('gives up on silence instead of inventing a tempo', () => {
    expect(detectBpm(new Float32Array(SR * 10), SR)).toBeNull()
    expect(detectKey(new Float32Array(SR * 10), SR)).toBeNull()
  })
  it('reports low confidence when the tempo drifts', () => {
    const x = new Float32Array(SR * 60)
    let t = 0.2
    for (let i = 0; t < 59; i++) {
      for (let k = 0; k < 300; k++) x[Math.round(t * SR) + k] = 0.8 * (1 - k / 300) * (k % 7 < 3 ? 1 : -1)
      t += 60 / (110 + 14 * Math.sin(i / 9))
    }
    expect(detectBpm(x, SR)?.confidence ?? 0).toBeLessThan(0.25)
  })
  it('names keys', () => {
    expect(keyName(21)).toBe('Am')
    expect(camelot(21)).toBe('8A')
    expect(camelot(0)).toBe('8B')
    for (let k = 0; k < 24; k++) {
      expect(parseKey(camelot(k))).toBe(k)
      expect(parseKey(keyName(k))).toBe(k)
    }
    expect(keysCompatible(21, 0)).toBe(true)
    expect(keysCompatible(21, 22)).toBe(false)
  })
  it('separates frequency bands in the waveform', () => {
    const lo = buildWaveform(sine(60, 1), SR)
    const hi = buildWaveform(sine(9000, 1), SR)
    expect(lo.detail.length).toBe(COLS * 3)
    const i = 150 * 3
    expect(lo.detail[i]).toBeGreaterThan(lo.detail[i + 2] * 5)
    expect(hi.detail[i + 2]).toBeGreaterThan(hi.detail[i] * 5)
  })
})
