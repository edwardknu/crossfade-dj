import type { Playlist, Track } from './types'
import { newTrack, uid } from './types'

export interface Backup {
  app: 'crossfade-dj'
  version: 1
  exportedAt: string
  tracks: Track[]
  playlists: Playlist[]
  prefs?: unknown
}

/** Everything except the audio itself: tags, tempo, grids, cues, loops, playlists and preferences. */
export const makeBackup = (tracks: Track[], playlists: Playlist[], prefs: unknown): Backup => ({
  app: 'crossfade-dj', version: 1, exportedAt: new Date().toISOString(), tracks, playlists, prefs,
})

export function parseBackup(text: string): Backup {
  let b: Backup
  try {
    b = JSON.parse(text)
  } catch {
    throw new Error('That file is not a library backup.')
  }
  if (b?.app !== 'crossfade-dj' || !Array.isArray(b.tracks) || !Array.isArray(b.playlists)) throw new Error('That file is not a library backup.')
  if (b.version !== 1) throw new Error('That backup was made by a newer version of this app.')
  return b
}

export const fingerprint = (t: { fileName: string; size: number }) => `${t.fileName.toLowerCase()}|${t.size}`

/**
 * Merge a backup into the current library. Tracks whose audio is already here take on the backed-up
 * preparation; the rest are added as missing until their files are picked again.
 */
export function mergeBackup(b: Backup, tracks: Track[], playlists: Playlist[]) {
  const byPrint = new Map(tracks.map((t) => [fingerprint(t), t]))
  const idMap = new Map<string, string>()
  const changed: Track[] = []
  for (const raw of b.tracks) {
    const old = newTrack(raw)
    const here = byPrint.get(fingerprint(old))
    if (here) {
      idMap.set(old.id, here.id)
      // Keep what belongs to this browser: where the audio is and whether a waveform exists.
      changed.push({ ...old, id: here.id, source: here.source, analysis: here.analysis, hasArt: here.hasArt })
    } else {
      idMap.set(old.id, old.id)
      changed.push({ ...old, source: 'missing', hasArt: false })
    }
  }
  const names = new Map(playlists.map((p) => [p.name, p]))
  const lists = b.playlists.map((p) => {
    const ids = p.trackIds.flatMap((id) => idMap.get(id) ?? [])
    const same = names.get(p.name)
    return same ? { ...same, trackIds: [...new Set([...same.trackIds, ...ids])] } : { ...p, id: uid(), trackIds: ids }
  })
  return { tracks: changed, playlists: lists }
}
