import { describe, expect, it } from 'vitest'
import { keyColor, openKey, parseKey } from '../src/analysis/key'
import { mixZones } from '../src/analysis/zones'
import { keyNow } from '../src/state/actions'

/** A 200 second song: quiet until 32 s, loud until 160 s, quiet to the end. */
const song = (level: (t: number) => number) => {
  const n = 1200
  const overview = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) overview.fill(level((i / n) * 200), i * 3, i * 3 + 3)
  return { overview, duration: 200, detail: new Uint8Array(3) }
}
describe('mix in and mix out hints', () => {
  const grid = { bpm: 120, anchor: 0 }
  it('mark the quiet opening and ending', () => {
    const z = mixZones(song((t) => (t < 32 || t > 160 ? 60 : 220)), grid)!
    expect(z.in[0]).toBeLessThan(1)
    expect(z.in[1]).toBeCloseTo(32, 0)
    expect(z.out[0]).toBeCloseTo(160, 0)
    expect(z.out[1]).toBeGreaterThan(198)
  })
  it('leave eight bars when a song is loud throughout, and skip silence', () => {
    const z = mixZones(song((t) => (t < 5 ? 0 : 220)), grid)!
    expect(z.in[0]).toBeCloseTo(5, 0)
    expect(z.in[1] - z.in[0]).toBeCloseTo(16, 0)
    expect(z.out[1] - z.out[0]).toBeCloseTo(16, 0)
  })
  it('stay away for silence and very short sounds', () => {
    expect(mixZones(song(() => 0), grid)).toBeNull()
    expect(mixZones({ ...song(() => 200), duration: 20 }, grid)).toBeNull()
  })
})
it('Open Key names match the standard wheel', () => {
  const k = (s: string) => openKey(parseKey(s)!)
  expect([k('C'), k('Am'), k('G'), k('Em'), k('F'), k('Dm'), k('Db')]).toEqual(['1d', '1m', '2d', '2m', '12d', '12m', '8d'])
  expect(new Set(Array.from({ length: 24 }, (_, i) => openKey(i))).size).toBe(24)
  expect(keyColor(0)).toBe(keyColor(21)) // C major and A minor mix, so they share a colour
})
it('a shifted song shows the key you hear', () => {
  expect(keyNow(0, 2)).toBe(2)
  expect(keyNow(21, 3)).toBe(12)
  expect(keyNow(12, -1)).toBe(23)
  expect(keyNow(null, 3)).toBeNull()
})
