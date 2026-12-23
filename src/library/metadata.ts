export interface Meta {
  title?: string
  artist?: string
  album?: string
  duration?: number
  format?: string
  art?: Blob
}

const EXT = /\.(mp3|wav|wave|flac|aac|m4a|mp4|ogg|oga|opus|webm|aif|aiff|weba|caf)$/i
export const isAudio = (f: { name: string; type?: string }) => f.type?.startsWith('audio/') || EXT.test(f.name)

export function splitFileName(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[.\s-]+(?=\D)/, '').trim()
  const m = /^(.+?)\s+[-\u2013]\s+(.+)$/.exec(base)
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base || name }
}

async function thumbnail(data: Uint8Array, type: string): Promise<Blob | undefined> {
  try {
    const bmp = await createImageBitmap(new Blob([data as BlobPart], { type }))
    const s = 192
    const c = document.createElement('canvas')
    c.width = c.height = s
    const k = Math.max(s / bmp.width, s / bmp.height)
    c.getContext('2d')!.drawImage(bmp, (s - bmp.width * k) / 2, (s - bmp.height * k) / 2, bmp.width * k, bmp.height * k)
    bmp.close()
    return await new Promise((r) => c.toBlob((b) => r(b ?? undefined), 'image/jpeg', 0.85))
  } catch {
    return undefined
  }
}

/** Reads embedded tags, falling back to an "Artist - Title" file name. */
export async function readMeta(file: File): Promise<Meta> {
  const guess = splitFileName(file.name)
  const ext = (/\.([^.]+)$/.exec(file.name)?.[1] ?? '').toUpperCase()
  try {
    const mm = await import('music-metadata')
    const { common, format } = await mm.parseBlob(file, { duration: false })
    const pic = mm.selectCover(common.picture)
    return {
      title: common.title || guess.title,
      artist: common.artist || guess.artist,
      album: common.album,
      duration: format.duration,
      format: format.bitrate && !format.lossless ? `${ext} ${Math.round(format.bitrate / 1000)}` : ext,
      art: pic ? await thumbnail(pic.data, pic.format) : undefined,
    }
  } catch {
    return { ...guess, format: ext }
  }
}
