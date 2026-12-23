import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Waveform } from '../analysis/waveform'
import type { Playlist, Recording, SampleSlot, Track } from './types'

interface Schema extends DBSchema {
  tracks: { key: string; value: Track }
  files: { key: string; value: { id: string; blob: Blob } }
  handles: { key: string; value: { id: string; handle: FileSystemFileHandle } }
  waves: { key: string; value: Waveform & { id: string } }
  art: { key: string; value: { id: string; blob: Blob } }
  playlists: { key: string; value: Playlist }
  samples: { key: number; value: SampleSlot }
  recordings: { key: string; value: Recording }
}

const STORES = ['tracks', 'files', 'handles', 'waves', 'art', 'playlists', 'recordings'] as const
let db: Promise<IDBPDatabase<Schema>> | null = null

export function open() {
  db ??= openDB<Schema>('crossfade-dj', 1, {
    upgrade(d) {
      for (const s of STORES) d.createObjectStore(s, { keyPath: 'id' })
      d.createObjectStore('samples', { keyPath: 'slot' })
    },
    // Another tab upgrading the database would otherwise be blocked by this one.
    blocking: (_a, _b, e) => (e.target as IDBDatabase).close(),
  })
  return db
}

/**
 * Safari in Private Browsing (and some older versions) refuses to store Blobs, so fall back to the
 * bytes themselves. Reading gives a Blob back either way.
 */
type BlobStore = 'files' | 'art' | 'samples' | 'recordings'
type Packed = { blob?: Blob; raw?: ArrayBuffer; mime?: string }
async function putBlob<S extends BlobStore>(store: S, value: Schema[S]['value']) {
  const d = await open()
  try {
    await d.put(store, value)
  } catch (e) {
    if ((e as Error).name === 'QuotaExceededError') throw e
    const { blob, ...rest } = value
    await d.put(store, { ...rest, raw: await blob.arrayBuffer(), mime: blob.type } as unknown as Schema[S]['value'])
  }
}
function unpack<T extends { blob: Blob }>(v: T): T {
  const { raw, mime, ...rest } = v as T & Packed
  return raw ? ({ ...rest, blob: new Blob([raw], { type: mime }) } as unknown as T) : v
}

export const allTracks = async () => (await open()).getAll('tracks')
export const putTrack = async (t: Track) => void (await (await open()).put('tracks', t))
export async function putTracks(list: Track[]) {
  const tx = (await open()).transaction('tracks', 'readwrite')
  for (const t of list) void tx.store.put(t)
  await tx.done
}
export async function removeTracks(ids: string[]) {
  const tx = (await open()).transaction(['tracks', 'files', 'handles', 'waves', 'art'], 'readwrite')
  for (const id of ids) for (const s of ['tracks', 'files', 'handles', 'waves', 'art'] as const) void tx.objectStore(s).delete(id)
  await tx.done
}

export const putFile = (id: string, blob: Blob) => putBlob('files', { id, blob })
export async function getFile(id: string) {
  const v = await (await open()).get('files', id)
  return v && unpack(v).blob
}
export const putHandle = async (id: string, handle: FileSystemFileHandle) => void (await (await open()).put('handles', { id, handle }))
export const getHandle = async (id: string) => (await (await open()).get('handles', id))?.handle
export const putWave = async (id: string, w: Waveform) => void (await (await open()).put('waves', { id, ...w }))
export const getWave = async (id: string): Promise<Waveform | undefined> => (await open()).get('waves', id)
export const putArt = (id: string, blob: Blob) => putBlob('art', { id, blob })
export async function getArt(id: string) {
  const v = await (await open()).get('art', id)
  return v && unpack(v).blob
}

export const allPlaylists = async () => (await open()).getAll('playlists')
export const putPlaylist = async (p: Playlist) => void (await (await open()).put('playlists', p))
export const deletePlaylist = async (id: string) => (await open()).delete('playlists', id)

export const allSamples = async () => (await (await open()).getAll('samples')).map(unpack)
export const putSample = (s: SampleSlot) => putBlob('samples', s)
export const deleteSample = async (slot: number) => (await open()).delete('samples', slot)

export const allRecordings = async () => (await (await open()).getAll('recordings')).map(unpack)
export const putRecording = (r: Recording) => putBlob('recordings', r)
export const deleteRecording = async (id: string) => (await open()).delete('recordings', id)
