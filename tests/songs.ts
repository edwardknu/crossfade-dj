import { expect, it } from 'vitest'
import { detectBpm } from '../src/analysis/bpm'
import { detectKey, keyName, keysCompatible } from '../src/analysis/key'
import { renderSong, type SongSpec } from '../src/demo/synth'
import { SR } from './util'

export const songs: SongSpec[] = [
  { title: 'a', bpm: 122, root: 9, bars: 40, style: 'house', lead: 0.13 },
  { title: 'b', bpm: 128, root: 4, bars: 40, style: 'techno', lead: 0.37 },
  { title: 'c', bpm: 126, root: 7, bars: 40, style: 'breaks', lead: 0.08 },
  { title: 'd', bpm: 93.5, root: 2, bars: 32, style: 'breaks' },
  { title: 'e', bpm: 174, root: 0, bars: 40, style: 'breaks', lead: 0.2 },
  { title: 'f', bpm: 140.25, root: 5, bars: 40, style: 'house', lead: 0.5 },
  { title: 'g', bpm: 100, root: 10, bars: 32, style: 'house', lead: 0.3 },
  { title: 'h', bpm: 135, root: 1, bars: 40, style: 'techno', lead: 0.9 },
]

/** Checks tempo, beat position, bar line and key against the known answers. */
export function checkSongs(list: SongSpec[]) {
  it.each(list.map((s) => [`${s.style} ${s.bpm}`, s] as const))('%s', (_n, s) => {
    const [l, r] = renderSong(s)
    const x = l.map((v, i) => (v + r[i]) / 2)
    const g = detectBpm(x, SR)!
    const k = detectKey(x, SR)!
    const beat = 60 / s.bpm
    const off = (g.anchor - (s.lead ?? 0)) / beat
    const beatErr = Math.abs(off - Math.round(off)) * beat * 1000
    const barOff = ((Math.round(off) % 4) + 4) % 4
    console.log(s.style, s.bpm, '->', g.bpm, `beat ${beatErr.toFixed(1)}ms bar+${barOff} conf ${g.confidence.toFixed(2)} key ${keyName(k)} want ${keyName(s.root + 12)}`)
    const octave = [0.5, 1, 2].find((m) => Math.abs(g.bpm * m - s.bpm) < 0.03)
    expect(octave).toBeDefined()
    expect(beatErr).toBeLessThan(12)
    expect(g.confidence).toBeGreaterThan(0.4)
    expect(g.anchor).toBeLessThan(240 / g.bpm)
    if (octave === 1) expect(barOff).toBe(0)
    expect(keysCompatible(k, s.root + 12)).toBe(true)
  })
}
