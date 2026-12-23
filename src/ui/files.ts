import type { Incoming } from '../state/library'
import { importFiles } from '../state/library'
import { isAudio } from '../library/metadata'
import { activeWindow } from './windows'

type WithHandles = Window & {
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>
}

export const canLink = () => typeof (window as WithHandles).showOpenFilePicker === 'function'

/** Files from a drop, including folders and (in Chrome and Edge) reusable handles. */
export async function filesFrom(dt: DataTransfer): Promise<Incoming[]> {
  type Item = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }
  const items = [...dt.items].filter((i) => i.kind === 'file') as Item[]
  // Everything must be read from the event before the first await.
  const picks = items.map((i) => ({ handle: i.getAsFileSystemHandle?.() ?? null, entry: i.webkitGetAsEntry?.() ?? null, file: i.getAsFile() }))
  const out: Incoming[] = []
  for (const p of picks) {
    const h = await p.handle?.catch(() => null)
    if (h?.kind === 'directory') await walk(h as FileSystemDirectoryHandle, out)
    else if (h?.kind === 'file' && p.file) out.push({ file: p.file, handle: h as FileSystemFileHandle })
    else if (p.entry?.isDirectory) await walkEntry(p.entry as FileSystemDirectoryEntry, out)
    else if (p.file) out.push({ file: p.file })
  }
  return out
}

async function walk(dir: FileSystemDirectoryHandle, out: Incoming[]) {
  for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, out)
    else if (isAudio({ name: h.name })) out.push({ file: await (h as FileSystemFileHandle).getFile(), handle: h as FileSystemFileHandle })
  }
}
async function walkEntry(dir: FileSystemDirectoryEntry, out: Incoming[]) {
  const r = dir.createReader()
  for (;;) {
    const list = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no))
    if (!list.length) return
    for (const e of list) {
      if (e.isDirectory) await walkEntry(e as FileSystemDirectoryEntry, out)
      else if (isAudio({ name: e.name })) out.push({ file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) })
    }
  }
}

export function pickWithInput(o: { multiple?: boolean; accept?: string; folder?: boolean } = {}): Promise<File[]> {
  return new Promise((ok) => {
    // The window that was clicked has to be the one that opens the picker.
    const { document } = activeWindow()
    const i = document.createElement('input')
    i.type = 'file'
    i.multiple = o.multiple ?? true
    // iPad's Files app greys out FLAC and others under a bare audio/*, so extensions are listed too.
    i.accept = o.accept ?? 'audio/*,.mp3,.wav,.flac,.aac,.m4a,.ogg,.opus,.aif,.aiff'
    if (o.folder) (i as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true
    i.style.display = 'none'
    document.body.append(i)
    i.onchange = () => {
      ok([...(i.files ?? [])])
      i.remove()
    }
    i.oncancel = () => {
      ok([])
      i.remove()
    }
    i.click()
  })
}

export async function addMusic(link: boolean) {
  if (link && canLink()) {
    try {
      const hs = await (activeWindow() as WithHandles).showOpenFilePicker!({ multiple: true, types: [{ description: 'Audio', accept: { 'audio/*': ['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg', '.opus', '.aif', '.aiff'] } }] })
      return void importFiles(await Promise.all(hs.map(async (handle) => ({ file: await handle.getFile(), handle }))))
    } catch {
      return // picker closed
    }
  }
  const files = await pickWithInput()
  if (files.length) void importFiles(files.map((file) => ({ file })))
}

export async function addFolder(link: boolean) {
  const w = activeWindow() as WithHandles
  if (link && w.showDirectoryPicker) {
    try {
      const out: Incoming[] = []
      await walk(await w.showDirectoryPicker(), out)
      return void importFiles(out)
    } catch {
      return
    }
  }
  const files = (await pickWithInput({ folder: true })).filter(isAudio)
  if (files.length) void importFiles(files.map((file) => ({ file })))
}
export const canPickFolder = () => 'webkitdirectory' in document.createElement('input') && !matchMedia('(pointer: coarse)').matches
