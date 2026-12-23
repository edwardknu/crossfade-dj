import { describe, expect, it } from 'vitest'
import { KITS, renderSound } from '../src/demo/kits'

import { loopStart } from '../src/engine/sampler'

it('a loop is on the beat wherever in the beat it was tapped', () => {
  const len = 60 / 124.8
  for (let i = 0; i < 400; i++) {
    const beat = 12 + i / 100
    const { when, offset } = loopStart(beat, len, 50)
    expect(when).toBeGreaterThan(50)
    expect(when - 50).toBeLessThan(len + 0.011)
    // the deck's beat at the start time, less how far into the loop we begin, is a whole beat
    const b = beat + (when - 50 - offset) / len
    expect(Math.abs(b - Math.round(b))).toBeLessThan(1e-6)
  }
})

const SR = 48000
describe('built-in kits', () => {
  it('has five kits of eight uniquely named sounds', () => {
    expect(KITS).toHaveLength(5)
    for (const k of KITS) {
      expect(k.sounds).toHaveLength(8)
      expect(new Set(k.sounds.map((s) => s.name)).size).toBe(8)
    }
  })
  for (const k of KITS)
    it(`${k.name}: every sound is clean, audible and starts and ends without a click`, () => {
      for (const s of k.sounds) {
        const x = renderSound(s, SR, 124)
        let peak = 0, sum = 0, dc = 0
        for (const v of x) { peak = Math.max(peak, Math.abs(v)); sum += v * v; dc += v }
        const n = `${k.name} / ${s.name}`
        expect(Number.isFinite(sum), n).toBe(true)
        expect(peak, n).toBeCloseTo(0.8, 5)
        expect(Math.sqrt(sum / x.length), n).toBeGreaterThan(0.008)
        expect(Math.abs(dc / x.length), n).toBeLessThan(0.03)
        if (!s.loop) expect(Math.abs(x[x.length - 1]), n + ' end').toBeLessThan(0.05)
        expect(x.length / SR, n).toBeLessThan(12)
      }
    })
  it('timed sounds last a whole number of beats at any tempo', () => {
    for (const bpm of [87.3, 122, 174.55])
      for (const s of KITS.flatMap((k) => k.sounds).filter((x) => x.timed)) {
        const beats = (renderSound(s, SR, bpm).length / SR) * (bpm / 60)
        expect(Math.abs(beats - Math.round(beats)), s.name).toBeLessThan(0.0002)
      }
  })
  it('loops wrap round without a jump bigger than the ones inside them', () => {
    for (const s of KITS.find((k) => k.id === 'loops')!.sounds) {
      const x = renderSound(s, SR, 124)
      // A drum hit on beat one is itself a jump, so compare with the same hit one beat later or the largest step inside.
      let big = 0
      for (let i = 1; i < x.length; i++) big = Math.max(big, Math.abs(x[i] - x[i - 1]))
      expect(Math.abs(x[0] - x[x.length - 1]), s.name).toBeLessThanOrEqual(big * 1.05)
    }
  })
})
