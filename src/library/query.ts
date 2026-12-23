import { camelot, camelotOrder, keyName, keysCompatible, openKey } from '../analysis/key'
import type { Playlist, Track } from './types'

export type SortKey = 'title' | 'artist' | 'album' | 'bpm' | 'key' | 'duration' | 'addedAt' | 'lastPlayed' | 'order'
export type View = { kind: 'all' | 'favorites' | 'recent' | 'missing' } | { kind: 'playlist'; id: string } | { kind: 'tag'; tag: string } | { kind: 'match'; id: string }

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const cache = new WeakMap<Track, string>()
const haystack = (t: Track) => {
  let h = cache.get(t)
  if (h === undefined) {
    const key = t.key === null ? '' : `${keyName(t.key)} ${camelot(t.key)} ${openKey(t.key)}`
    cache.set(t, (h = fold([t.title, t.artist, t.album, key, t.bpm ? Math.round(t.bpm) : '', t.format, ...t.tags].join(' '))))
  }
  return h
}

/** Songs that would follow `ref` well: close enough in tempo to match, with keys that fit first. */
export function suggest(all: Track[], ref: Track | undefined): Track[] {
  if (!ref?.bpm) return []
  return all
    .flatMap((t) => {
      if (t.id === ref.id || !t.bpm || t.source === 'missing') return []
      const off = Math.min(...[0.5, 1, 2].map((k) => Math.abs(Math.log2((t.bpm! * k) / ref.bpm!))))
      if (off > Math.log2(1.08)) return []
      return [{ t, score: off * 10 + (ref.key !== null && t.key !== null && keysCompatible(ref.key, t.key) ? 0 : 1.5) }]
    })
    .sort((a, b) => a.score - b.score)
    .map((x) => x.t)
}

/** Every word must match somewhere. `120-126` filters by tempo. */
export function matches(t: Track, search: string) {
  return fold(search).split(/\s+/).filter(Boolean).every((w) => {
    const r = /^(\d{2,3})-(\d{2,3})$/.exec(w)
    return r ? t.bpm !== null && t.bpm >= +r[1] && t.bpm <= +r[2] : haystack(t).includes(w)
  })
}

export function selectTracks(all: Track[], playlists: Playlist[], view: View, search: string, sort: SortKey, dir: 1 | -1): Track[] {
  let list: Track[]
  if (view.kind === 'playlist') {
    const by = new Map(all.map((t) => [t.id, t]))
    list = (playlists.find((p) => p.id === view.id)?.trackIds ?? []).flatMap((id) => by.get(id) ?? [])
  } else if (view.kind === 'favorites') list = all.filter((t) => t.favorite)
  else if (view.kind === 'recent') list = all.filter((t) => t.lastPlayed)
  else if (view.kind === 'missing') list = all.filter((t) => t.source === 'missing')
  else if (view.kind === 'match') list = suggest(all, all.find((t) => t.id === view.id))
  else if (view.kind === 'tag') list = all.filter((t) => t.tags.includes(view.tag))
  else list = all.slice()
  if (search.trim()) list = list.filter((t) => matches(t, search))
  if (sort === 'order') return dir === 1 ? list : list.slice().reverse()
  const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
  return list.slice().sort((a, b) => {
    if (sort === 'title' || sort === 'artist' || sort === 'album') {
      // Blank values go last in either direction.
      if (!a[sort] !== !b[sort]) return a[sort] ? -1 : 1
      return text(a[sort], b[sort]) * dir || text(a.title, b.title)
    }
    const v = (t: Track) => (sort === 'key' ? (t.key === null ? null : camelotOrder(t.key)) : t[sort] || null)
    const x = v(a)
    const y = v(b)
    if (x === null || y === null) return x === y ? text(a.title, b.title) : x === null ? 1 : -1
    return (x - y) * dir || text(a.title, b.title)
  })
}
