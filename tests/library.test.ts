import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { autoTrim, loudness } from '../src/analysis/loudness'
import { dbToGain, eqGain, trimDb } from '../src/engine/mixer'
import { encodeWav } from '../src/engine/wav'
import { makeBackup, mergeBackup, parseBackup } from '../src/library/backup'
import * as db from '../src/library/db'
import { isAudio, splitFileName } from '../src/library/metadata'
import { matches, selectTracks } from '../src/library/query'
import { newTrack } from '../src/library/types'

const t = (title: string, more = {}) => newTrack({ fileName: title + '.mp3', title, size: 10, ...more })

describe('search and sort', () => {
  const a = t('Déjà Vu', { artist: 'Zoë', bpm: 124, key: 0, tags: ['late'] })
  const b = t('Track 10', { artist: '', bpm: null, favorite: true })
  const c = t('Track 9', { artist: 'Abe', bpm: 99.6, lastPlayed: 5, source: 'missing' })
  const all = [a, b, c]
  it('ignores accents and case, needs every word, and reads tempo ranges', () => {
    expect(matches(a, 'deja zoe')).toBe(true)
    expect(matches(a, 'deja nope')).toBe(false)
    expect(matches(a, '120-126 late')).toBe(true)
    expect(matches(b, '120-126')).toBe(false)
  })
  it('sorts numbers inside names naturally and keeps blanks last both ways', () => {
    const go = (k: any, d: 1 | -1) => selectTracks(all, [], { kind: 'all' }, '', k, d).map((x) => x.title)
    expect(go('title', 1)).toEqual(['Déjà Vu', 'Track 9', 'Track 10'])
    expect(go('artist', 1).at(-1)).toBe('Track 10')
    expect(go('artist', -1)).toEqual(['Déjà Vu', 'Track 9', 'Track 10'])
    expect(go('bpm', -1)).toEqual(['Déjà Vu', 'Track 9', 'Track 10'])
    expect(go('bpm', 1)).toEqual(['Track 9', 'Déjà Vu', 'Track 10'])
  })
  it('has the special views', () => {
    const v = (view: any, pl: any[] = []) => selectTracks(all, pl, view, '', 'order', 1).map((x) => x.title)
    expect(v({ kind: 'favorites' })).toEqual(['Track 10'])
    expect(v({ kind: 'missing' })).toEqual(['Track 9'])
    expect(v({ kind: 'recent' })).toEqual(['Track 9'])
    expect(v({ kind: 'tag', tag: 'late' })).toEqual(['Déjà Vu'])
    expect(v({ kind: 'playlist', id: 'p' }, [{ id: 'p', trackIds: [c.id, 'gone', a.id] }])).toEqual(['Track 9', 'Déjà Vu'])
  })
})

describe('backup', () => {
  it('reapplies preparation to tracks already here and lists the rest as missing', () => {
    const old = [t('One', { cue: 7, bpm: 120 }), t('Two')]
    const b = parseBackup(JSON.stringify(makeBackup(old, [{ id: 'p', name: 'Set', trackIds: old.map((x) => x.id), createdAt: 1 }], {})))
    const here = t('One', { source: 'link', analysis: 'done' })
    const m = mergeBackup(b, [here], [{ id: 'q', name: 'Set', trackIds: [here.id], createdAt: 1 }])
    const one = m.tracks.find((x) => x.id === here.id)!
    expect([one.cue, one.bpm, one.source]).toEqual([7, 120, 'link'])
    expect(m.tracks.find((x) => x.title === 'Two')!.source).toBe('missing')
    expect(m.playlists).toHaveLength(1)
    expect(m.playlists[0]).toMatchObject({ id: 'q', trackIds: [here.id, old[1].id] })
  })
  it('refuses other files with a clear message', () => {
    for (const s of ['nope', '{}', 'null', '[]']) expect(() => parseBackup(s)).toThrow('not a library backup')
  })
})

describe('storage', () => {
  it('round-trips tracks and audio, and deleting removes every trace', async () => {
    const x = t('Stored', { hotCues: [{ pos: 1, color: '#fff' }, null, null, null, null, null, null, null] })
    await db.putTrack(x)
    await db.putFile(x.id, new Blob(['abc']))
    expect((await db.allTracks())[0]).toEqual(x)
    expect(await db.getFile(x.id)).toBeTruthy()
    await db.removeTracks([x.id])
    expect(await db.allTracks()).toEqual([])
    expect(await db.getFile(x.id)).toBeUndefined()
  })
})

describe('storage when the browser refuses Blobs, as Safari does in Private Browsing', () => {
  it('stores the bytes instead and still hands back a Blob', async () => {
    const real = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (v: any, ...r: any[]) {
      if (v.blob) throw new DOMException('Error preparing Blob/File data', 'UnknownError')
      return real.call(this, v, ...r)
    }
    try {
      await db.putFile('x', new Blob(['hello'], { type: 'audio/mpeg' }))
      await db.putSample({ slot: 3, name: 'Hit', loop: true, volume: 0.5, blob: new Blob(['hit']) })
    } finally {
      IDBObjectStore.prototype.put = real
    }
    const f = (await db.getFile('x'))!
    expect([await f.text(), f.type]).toEqual(['hello', 'audio/mpeg'])
    const s = (await db.allSamples())[0]
    expect([s.name, s.loop, await s.blob.text()]).toEqual(['Hit', true, 'hit'])
  })
})

describe('files and levels', () => {
  it('reads artist and title from file names', () => {
    expect(splitFileName('01 - Daft Band - Some_Song.mp3')).toEqual({ artist: 'Daft Band', title: 'Some Song' })
    expect(splitFileName('99 Problems.mp3').title).toContain('Problems')
    expect(splitFileName('anything.flac')).toEqual({ artist: '', title: 'anything' })
    expect(isAudio({ name: 'a.FLAC' })).toBe(true)
    expect(isAudio({ name: 'cover.jpg' })).toBe(false)
  })
  it('writes a valid WAV', async () => {
    const v = new DataView(await encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5, 2, -2])], 48000).arrayBuffer())
    expect(v.byteLength).toBe(44 + 12)
    expect(v.getUint32(24, true)).toBe(48000)
    expect(v.getUint16(22, true)).toBe(2)
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 16384, 32767, 32767])
  })
  it('auto gain brings quiet and loud tracks to the same level', () => {
    const tone = (g: number) => Float32Array.from({ length: 44100 * 4 }, (_, i) => g * Math.sin(i * 0.1))
    const out = [0.2, 0.5].map((g) => { const db = loudness(tone(g), 44100)!; return db + 20 * Math.log10(dbToGain(trimDb(autoTrim(db)))) })
    expect(Math.abs(out[0] - out[1])).toBeLessThan(0.3)
    expect(loudness(new Float32Array(44100), 44100)).toBeNull()
    expect(eqGain(0)).toBeCloseTo(1, 5)
    expect(eqGain(-1)).toBe(0)
  })
})
