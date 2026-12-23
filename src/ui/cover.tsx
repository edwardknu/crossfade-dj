import { useEffect, useState } from 'react'
import * as db from '../library/db'
import type { Track } from '../library/types'

/** Artwork addresses, newest last. Only a few hundred are kept, so a big library doesn't fill the memory. */
const urls = new Map<string, Promise<string | null>>()
function artUrl(id: string) {
  let u = urls.get(id)
  if (!u) {
    u = db.getArt(id).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null)
    urls.set(id, u)
    if (urls.size > 300) {
      const [old, gone] = urls.entries().next().value!
      urls.delete(old)
      void gone.then((x) => x && URL.revokeObjectURL(x))
    }
  }
  return u
}
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360

/** The song's artwork, or a plain record in a colour of its own. */
export function Cover({ t }: { t: Track }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setUrl(null)
    if (t.hasArt) void artUrl(t.id).then((u) => live && setUrl(u))
    return () => {
      live = false
    }
  }, [t.id, t.hasArt])
  return url ? <img className="cover" src={url} alt="" draggable={false} /> : <i className="cover" style={{ background: `hsl(${hue(t.title + t.artist)} 38% 52%)` }} aria-hidden />
}
