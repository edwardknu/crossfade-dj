import type { Grid } from '../engine/dsp/grid'
import type { KeyIndex } from '../analysis/key'

export interface HotCue {
  pos: number
  /** present when the pad stores a loop */
  end?: number
  color: string
  name?: string
}

export interface Track {
  id: string
  title: string
  artist: string
  album: string
  duration: number
  bpm: number | null
  key: KeyIndex | null
  format: string
  fileName: string
  /** folder path when the browser reveals it */
  path: string
  size: number
  addedAt: number
  lastPlayed: number
  plays: number
  favorite: boolean
  tags: string[]
  /** where the audio is: copied into the browser, linked on disk, or no longer reachable */
  source: 'copy' | 'link' | 'missing'
  analysis: 'pending' | 'done' | 'failed'
  error?: string
  grid: Grid | null
  gridConfidence: number
  /** loudness in dB, for automatic gain */
  loudness: number | null
  cue: number
  hotCues: (HotCue | null)[]
  loop: { start: number; end: number } | null
  hasArt: boolean
}

export interface Playlist {
  id: string
  name: string
  trackIds: string[]
  createdAt: number
}

export interface SampleSlot {
  slot: number
  name: string
  blob: Blob
  loop: boolean
  volume: number
  kit?: string
}

export interface Recording {
  id: string
  name: string
  date: number
  seconds: number
  ext: string
  size: number
  blob: Blob
}

export const PADS = 8
export const CUE_COLORS = ['#e5484d', '#f08c2e', '#e8c93a', '#4fb35a', '#35b5a6', '#4a90e2', '#9a6be0', '#e06bb0']

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2))

export const newTrack = (p: Partial<Track> & { fileName: string }): Track => ({
  id: uid(), title: p.fileName.replace(/\.[^.]+$/, ''), artist: '', album: '', duration: 0, bpm: null, key: null, format: '',
  path: '', size: 0, addedAt: Date.now(), lastPlayed: 0, plays: 0, favorite: false, tags: [], source: 'copy', analysis: 'pending',
  grid: null, gridConfidence: 0, loudness: null, cue: 0, hotCues: Array(PADS).fill(null), loop: null, hasArt: false, ...p,
})
