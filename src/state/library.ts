import { analyze } from '../analysis/client'
import { encodeWav } from '../engine/wav'
import * as db from '../library/db'
import { fingerprint, makeBackup, mergeBackup, parseBackup } from '../library/backup'
import { isAudio, readMeta } from '../library/metadata'
import { newTrack, uid, type Playlist, type Recording, type Track } from '../library/types'
import { engine } from './audio'
import { get, prefsOf, set, toast, withPrefs } from './store'

const RANGES = { auto: { min: 70, max: 180 }, slow: { min: 58, max: 115 }, mid: { min: 78, max: 155 }, fast: { min: 98, max: 195 } }

export async function openLibrary() {
  try {
    const [tracks, playlists, recordings] = await Promise.all([db.allTracks(), db.allPlaylists(), db.allRecordings()])
    playlists.sort((a, b) => a.createdAt - b.createdAt)
    recordings.sort((a, b) => b.date - a.date)
    // Later releases may add fields; fill them in.
    set({ tracks: tracks.map((t) => newTrack(t)), playlists, recordings, libraryReady: true })
  } catch (e) {
    set({ libraryReady: true })
    toast(`This browser is blocking storage, so your library won't be kept after you close the page. ${(e as Error).message}`, 'warn')
  }
  void refreshStorage()
  pump()
}

export async function refreshStorage() {
  if (!navigator.storage?.estimate) return
  const e = await navigator.storage.estimate()
  const persistent = (await navigator.storage.persisted?.()) ?? false
  set({ storage: { used: e.usage ?? 0, quota: e.quota ?? 0, persistent } })
}

/** Update a track everywhere it appears (list and decks) and save it. */
export function updateTrack(id: string, change: Partial<Track> | ((t: Track) => Track)) {
  const old = get().tracks.find((t) => t.id === id)
  if (!old) return
  const t = typeof change === 'function' ? change(old) : { ...old, ...change }
  set((s) => ({
    tracks: s.tracks.map((x) => (x.id === id ? t : x)),
    decks: s.decks.map((d) => (d.track?.id === id ? { ...d, track: t } : d)) as typeof s.decks,
  }))
  void db.putTrack(t).catch(() => {})
}

// ---- import ------------------------------------------------------------------------------------

export interface Incoming {
  file: File
  handle?: FileSystemFileHandle
}

export async function importFiles(items: Incoming[]) {
  const audio = items.filter((i) => isAudio(i.file))
  const skipped = items.length - audio.length
  if (!audio.length) {
    if (items.length) toast('Those files are not audio this app can read. Try MP3, M4A, WAV or FLAC.', 'warn')
    return []
  }
  void navigator.storage?.persist?.().then(refreshStorage)
  const link = get().settings.storage === 'link'
  const known = new Map(get().tracks.map((t) => [fingerprint(t), t]))
  const added: Track[] = []
  let dupes = 0
  let relinked = 0
  let failed = 0
  let why = ''
  set({ importing: { done: 0, total: audio.length } })
  for (const [i, { file, handle }] of audio.entries()) {
    const print = fingerprint({ fileName: file.name, size: file.size })
    const same = known.get(print)
    if (same && same.source !== 'missing') dupes++
    else {
      try {
        const id = same?.id ?? uid()
        const source = await store(id, file, link ? handle : undefined)
        if (same) {
          updateTrack(id, { source, analysis: (await db.getWave(id)) ? 'done' : 'pending' })
          relinked++
        } else {
          const m = await readMeta(file)
          if (m.art) await db.putArt(id, m.art)
          const t = newTrack({
            id, fileName: file.name, title: m.title || file.name, artist: m.artist ?? '', album: m.album ?? '', duration: m.duration ?? 0,
            format: m.format ?? '', path: file.webkitRelativePath || '', size: file.size, source, hasArt: !!m.art,
          })
          await db.putTrack(t)
          known.set(print, t)
          added.push(t)
          set((s) => ({ tracks: [...s.tracks, t] }))
        }
      } catch (e) {
        failed++
        why = (e as Error).message
        if ((e as Error).name === 'QuotaExceededError') {
          toast('The browser is out of space for music. Delete some tracks, or in Settings choose "Link to original files".', 'warn')
          break
        }
      }
    }
    set({ importing: { done: i + 1, total: audio.length } })
  }
  set({ importing: null })
  const parts = [
    added.length && `${added.length} ${added.length === 1 ? 'track' : 'tracks'} added`,
    relinked && `${relinked} reconnected`,
    dupes && `${dupes} already in the library`,
    skipped && `${skipped} not audio`,
    failed && `${failed} could not be saved${why ? ` (${why})` : ''}`,
  ].filter(Boolean)
  toast(parts.join(', ') + '.', failed ? 'warn' : 'info')
  void refreshStorage()
  pump()
  return added
}

async function store(id: string, file: File, handle?: FileSystemFileHandle): Promise<Track['source']> {
  if (handle) {
    await db.putHandle(id, handle)
    return 'link'
  }
  await db.putFile(id, new Blob([file], { type: file.type }))
  return 'copy'
}

type PermHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
}

/** The audio for a track. `ask` may show a permission prompt, so only pass it from a user action. */
export async function trackFile(t: Track, ask = true): Promise<Blob> {
  const copy = await db.getFile(t.id)
  if (copy) return copy
  const h = (await db.getHandle(t.id)) as PermHandle | undefined
  if (h) {
    let p = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted'
    if (p === 'prompt' && ask) p = (await h.requestPermission?.({ mode: 'read' })) ?? 'denied'
    if (p !== 'granted') throw new Error(ask ? 'Permission to read that file was declined.' : 'waiting for permission')
    try {
      return await h.getFile()
    } catch {
      /* moved or deleted: fall through to missing */
    }
  }
  updateTrack(t.id, { source: 'missing' })
  throw new Error(`"${t.title}" can't be found. Use Reconnect files in the Missing list to pick it again.`)
}

// ---- analysis queue ----------------------------------------------------------------------------

let busy = false
const tried = new Set<string>()

/** Analyses waiting tracks one at a time. Tracks already on a deck go first. */
export async function pump() {
  if (busy || !engine) return
  busy = true
  try {
    for (;;) {
      const waiting = get().tracks.filter((t) => t.analysis === 'pending' && t.source !== 'missing' && !tried.has(t.id))
      const onDeck = get().decks.map((d) => d.track?.id)
      const t = waiting.find((x) => onDeck.includes(x.id)) ?? waiting[0]
      if (!t) break
      tried.add(t.id)
      await analyzeTrack(t.id).catch(() => {})
    }
  } finally {
    busy = false
  }
}

export async function analyzeTrack(id: string, keepGrid = false) {
  const t = get().tracks.find((x) => x.id === id)
  if (!t) return
  let blob: Blob
  try {
    blob = await trackFile(t, false)
  } catch {
    return // linked file waiting for permission; it is analysed when loaded
  }
  try {
    const buf = await engine.ctx.decodeAudioData(await blob.arrayBuffer())
    await finishAnalysis(id, buf, keepGrid)
  } catch (e) {
    updateTrack(id, { analysis: 'failed', error: (e as Error).name === 'EncodingError' ? 'This browser cannot decode the file.' : (e as Error).message })
  }
}

export async function finishAnalysis(id: string, buf: AudioBuffer, keepGrid = false) {
  const a = await analyze(buf, RANGES[get().settings.bpmRange])
  await db.putWave(id, a.wave).catch(() => {})
  updateTrack(id, (t) => ({
    ...t, analysis: 'done', error: undefined, duration: buf.duration, loudness: a.loudness, key: a.key,
    ...(keepGrid && t.grid
      ? {}
      : { bpm: a.grid?.bpm ?? null, grid: a.grid && { bpm: a.grid.bpm, anchor: a.grid.anchor }, gridConfidence: a.grid?.confidence ?? 0 }),
  }))
  return a.wave
}

// ---- organising --------------------------------------------------------------------------------

export function deleteTracks(ids: string[]) {
  const loaded = new Set(get().decks.map((d) => d.track?.id))
  const go = ids.filter((id) => !loaded.has(id))
  if (go.length < ids.length) toast('Tracks loaded on a deck were kept. Eject them first.', 'warn')
  if (!go.length) return
  const gone = new Set(go)
  set((s) => ({
    tracks: s.tracks.filter((t) => !gone.has(t.id)), selected: [],
    playlists: s.playlists.map((p) => (p.trackIds.some((i) => gone.has(i)) ? { ...p, trackIds: p.trackIds.filter((i) => !gone.has(i)) } : p)),
  }))
  void db.removeTracks(go).then(refreshStorage)
  for (const p of get().playlists) void db.putPlaylist(p)
}

export function savePlaylist(p: Playlist) {
  set((s) => ({ playlists: s.playlists.some((x) => x.id === p.id) ? s.playlists.map((x) => (x.id === p.id ? p : x)) : [...s.playlists, p] }))
  void db.putPlaylist(p)
}
export function createPlaylist(name: string, trackIds: string[] = []) {
  const p = { id: uid(), name: name.trim() || 'New playlist', trackIds, createdAt: Date.now() }
  savePlaylist(p)
  return p
}
export function removePlaylist(id: string) {
  set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id), view: s.view.kind === 'playlist' && s.view.id === id ? { kind: 'all' } : s.view }))
  void db.deletePlaylist(id)
}
export function addToPlaylist(id: string, ids: string[]) {
  const p = get().playlists.find((x) => x.id === id)
  if (!p) return
  const fresh = ids.filter((i) => !p.trackIds.includes(i))
  savePlaylist({ ...p, trackIds: [...p.trackIds, ...fresh] })
  toast(fresh.length ? `Added to ${p.name}.` : `Already in ${p.name}.`)
}

// ---- backup ------------------------------------------------------------------------------------

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

export function exportBackup() {
  const s = get()
  const json = JSON.stringify(makeBackup(s.tracks, s.playlists, prefsOf(s)))
  download(new Blob([json], { type: 'application/json' }), `dj-library-${new Date().toISOString().slice(0, 10)}.json`)
}

export async function importBackup(file: File) {
  try {
    const b = parseBackup(await file.text())
    const m = mergeBackup(b, get().tracks, get().playlists)
    const byId = new Map(get().tracks.map((t) => [t.id, t]))
    for (const t of m.tracks) byId.set(t.id, t)
    await db.putTracks(m.tracks)
    const lists = new Map(get().playlists.map((p) => [p.id, p]))
    for (const p of m.playlists) {
      lists.set(p.id, p)
      await db.putPlaylist(p)
    }
    set({ tracks: [...byId.values()], playlists: [...lists.values()] })
    if (b.prefs) {
      const { keys, fx, fxOrder, settings } = withPrefs(b.prefs)
      set({ keys, fx, fxOrder, settings: { ...settings!, output: get().settings.output, outputDevice: get().settings.outputDevice } })
    }
    const missing = m.tracks.filter((t) => t.source === 'missing').length
    toast(`Backup restored: ${m.tracks.length} tracks, ${b.playlists.length} playlists.` + (missing ? ` ${missing} need their audio files picked again.` : ''), missing ? 'warn' : 'info',
      missing ? { label: 'Show them', run: () => set({ view: { kind: 'missing' }, dock: 'library' }) } : undefined)
  } catch (e) {
    toast((e as Error).message, 'warn')
  }
}

// ---- practice tracks and recordings ------------------------------------------------------------

export async function addPracticeTracks() {
  set({ importing: { done: 0, total: 3 } })
  const { PRACTICE, renderSong } = await import('../demo/synth')
  const items: Incoming[] = []
  for (const [i, s] of PRACTICE.entries()) {
    await new Promise((r) => setTimeout(r, 30)) // let the progress message paint
    items.push({ file: new File([encodeWav(renderSong(s), 44100)], `Built-in - ${s.title}.wav`, { type: 'audio/wav' }) })
    set({ importing: { done: i + 1, total: 3 } })
  }
  return importFiles(items)
}

export async function saveRecording(r: Omit<Recording, 'id' | 'date' | 'size'>) {
  const rec: Recording = { ...r, id: uid(), date: Date.now(), size: r.blob.size }
  set((s) => ({ recordings: [rec, ...s.recordings] }))
  try {
    await db.putRecording(rec)
  } catch {
    toast('There is no room to keep this recording in the browser. Download it before closing the page.', 'warn')
  }
  void refreshStorage()
}
export function renameRecording(id: string, name: string) {
  const r = get().recordings.find((x) => x.id === id)
  if (!r) return
  const n = { ...r, name }
  set((s) => ({ recordings: s.recordings.map((x) => (x.id === id ? n : x)) }))
  void db.putRecording(n)
}
export function removeRecording(id: string) {
  set((s) => ({ recordings: s.recordings.filter((r) => r.id !== id) }))
  void db.deleteRecording(id).then(refreshStorage)
}
