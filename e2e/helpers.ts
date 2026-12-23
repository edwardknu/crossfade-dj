import { expect, type CDPSession, type Page } from '@playwright/test'

export const SR = 44100
type Gen = (t: number, i: number) => number

export function wav(sec: number, f: Gen): Buffer {
  const n = Math.round(sec * SR)
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(f(i / SR, i) * 32767))), 44 + i * 2)
  return b
}
/** Short tone bursts on every beat: easy to tell two decks apart and time precisely. */
export const beeps = (bpm: number, hz: number, sec: number, first = 0) =>
  wav(sec, (t) => {
    const p = (((t - first) % (60 / bpm)) + 60 / bpm) % (60 / bpm)
    return t >= first && p < 0.03 ? 0.8 * Math.sin(2 * Math.PI * hz * p) * (1 - p / 0.03) : 0
  })
/** Steady 60 Hz + 1 kHz + 8 kHz: one tone per EQ band. */
export const tones = (sec = 40) => wav(sec, (t) => 0.2 * (Math.sin(2 * Math.PI * 60 * t) + Math.sin(2 * Math.PI * 1000 * t) + Math.sin(2 * Math.PI * 8000 * t)))

export async function open(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/?test&view=software')
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
  await page.mouse.click(400, 18) // first gesture unlocks audio
  return errors
}

export async function addFiles(page: Page, files: { name: string; buffer: Buffer }[]) {
  const pick = page.waitForEvent('filechooser')
  // The File System Access picker can't be driven from tests, and is only used in link mode.
  await page.getByRole('button', { name: 'Add music' }).first().click()
  await (await pick).setFiles(files.map((f) => ({ ...f, mimeType: 'audio/wav' })))
  await expect.poll(() => page.evaluate(() => (window as any).dj.get().tracks.filter((t: any) => t.analysis !== 'pending').length), { timeout: 30_000 }).toBeGreaterThanOrEqual(files.length)
}

export async function loadDecks(page: Page, a?: string, b?: string) {
  for (const [name, d] of [[a, '1'], [b, '2']] as const) {
    if (!name) continue
    await page.getByRole('button', { name: `Load ${name} on deck ${d}` }).click()
    await expect.poll(() => status(page, d === '1' ? 0 : 1).then((s) => s.loaded)).toBe(true)
  }
}
export const status = (page: Page, d: 0 | 1) => page.evaluate((i) => ({ ...(window as any).dj.engine.status[i] }), d)
export const state = <T,>(page: Page, f: string): Promise<T> => page.evaluate((src) => new Function('s', 'return ' + src)((window as any).dj.get()), f)

/** Level in dB of given frequencies at the recording tap, measured on the live audio graph. */
export const spectrum = (page: Page, freqs: number[], settle = 250) =>
  page.evaluate(async ({ freqs, settle }) => {
    const w = window as any
    const e = w.dj.engine
    const a = (w.__an ??= (() => {
      const n = e.ctx.createAnalyser()
      n.fftSize = 16384
      n.smoothingTimeConstant = 0
      e.recorder.source.connect(n)
      return n
    })())
    await new Promise((r) => setTimeout(r, settle + 400))
    const d = new Float32Array(a.frequencyBinCount)
    a.getFloatFrequencyData(d)
    return freqs.map((f) => {
      const k = Math.round((f * a.fftSize) / e.ctx.sampleRate)
      return Math.max(-140, d[k - 1], d[k], d[k + 1])
    })
  }, { freqs, settle })

/** Drag a slider-type control by pixels with real mouse events. */
export async function drag(page: Page, name: string, dx: number, dy: number) {
  const b = (await page.getByRole('slider', { name, exact: true }).boundingBox())!
  // Grab faders by their current handle position's column; relative dragging works from anywhere.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
}
/** Choose what the eight pads do, in the wide software window. */
export const padMode = (page: Page, deck: 1 | 2, mode: string) => page.getByLabel(`Pad mode, deck ${deck}`, { exact: true }).selectOption({ label: mode })

/** Controls that are cut off, covered, off screen or (on touch) too small. */
export const badLayout = (page: Page, touch: boolean) =>
  page.evaluate((touch) => {
  const out: string[] = []
  if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) out.push('page scrolls')
  const scrolls = (e: Element | null): boolean => !!e && e !== document.body && (/(auto|scroll)/.test(getComputedStyle(e).overflow) || scrolls(e.parentElement))
  const els = [...document.querySelectorAll<HTMLElement>('button, [role=slider], select, input')].filter((e) => e.offsetParent && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.toasts'))
  const box = els.map((e) => e.getBoundingClientRect())
  els.forEach((e, i) => {
    const r = box[i], n = e.getAttribute('aria-label') || e.textContent!.trim()
    if (!r.width) return
    const inScroll = scrolls(e.parentElement)
    if (!inScroll && (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)) out.push(`off screen: ${n}`)
    if (touch && (r.height < 24 || r.width < 24)) out.push(`small: ${n} ${Math.round(r.width)}x${Math.round(r.height)}`)
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2) out.push(`text cut: ${n}`)
    if (inScroll) return
    els.forEach((o, j) => {
      if (j <= i || e.contains(o) || o.contains(e) || scrolls(o.parentElement)) return
      const q = box[j]
      if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) out.push(`overlap: ${n} / ${o.getAttribute('aria-label') || o.textContent!.trim()}`)
    })
  })
  // A deck or mixer whose content is taller than its box hides controls.
  for (const e of document.querySelectorAll<HTMLElement>('.decks > *')) if (e.scrollHeight > e.clientHeight + 2 && !/(auto|scroll)/.test(getComputedStyle(e).overflowY)) out.push(`clipped: ${e.className} ${e.scrollHeight}>${e.clientHeight}`)
  return [...new Set(out)]
}, touch)

/** Real multi-finger touches, sent through the browser's own input pipeline. */
export const fingers = (cdp: CDPSession) => {
  const down = new Map<number, { x: number; y: number }>()
  const pts = () => [...down].map(([id, p]) => ({ id, ...p }))
  return {
    async down(id: number, x: number, y: number) { down.set(id, { x, y }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts() }) },
    async move(...m: [number, number, number][]) { for (const [id, x, y] of m) down.set(id, { x, y }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts() }) },
    async up(id: number) { down.delete(id); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: pts() }) },
  }
}
