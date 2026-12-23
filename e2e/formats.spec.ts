import { Mp3Encoder } from '@breezystack/lamejs'
import { expect, test } from '@playwright/test'
import { SR, loadDecks, open, state, status } from './helpers'

/** Four-on-the-floor kick with offbeat hats and a bass note: enough of a song to analyse. */
function song(sec: number, bpm: number) {
  const x = new Int16Array(sec * SR), beat = (60 / bpm) * SR
  let seed = 1
  for (let i = 0; i < x.length; i++) {
    const p = (i % beat) / SR, h = ((i + beat / 2) % beat) / SR
    seed = (seed * 16807) % 2147483647
    x[i] = 32767 * (0.6 * Math.exp(-p * 18) * Math.sin(2 * Math.PI * (50 * p + 6 * (1 - Math.exp(-p * 40)))) + 0.12 * Math.exp(-h * 60) * (seed / 1073741823 - 1) + 0.12 * Math.sin((2 * Math.PI * 110 * i) / SR))
  }
  return x
}
function mp3(x: Int16Array, tags: Record<string, string>) {
  const enc = new Mp3Encoder(1, SR, 128), out: Buffer[] = []
  for (let i = 0; i < x.length; i += 1152) out.push(Buffer.from(enc.encodeBuffer(x.subarray(i, i + 1152))))
  out.push(Buffer.from(enc.flush()))
  const frames = Buffer.concat(Object.entries(tags).map(([id, v]) => {
    const body = Buffer.concat([Buffer.from([3]), Buffer.from(v, 'utf8')]), h = Buffer.alloc(10)
    h.write(id, 0); h.writeUInt32BE(body.length, 4)
    return Buffer.concat([h, body])
  }))
  const n = frames.length, head = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127])
  return Buffer.concat([head, frames, ...out])
}
/** Uncompressed ("verbatim") FLAC: a valid stream without needing a real encoder. */
function flac(x: Int16Array) {
  const bs = 4096, out: Buffer[] = []
  const crc = (b: Buffer, poly: number, bits: number) => { let c = 0; const top = 1 << (bits - 1), mask = (1 << bits) - 1; for (const v of b) { c ^= v << (bits - 8); for (let k = 0; k < 8; k++) c = (c & top ? (c << 1) ^ poly : c << 1) & mask } return c }
  const info = Buffer.alloc(34)
  info.writeUInt16BE(bs, 0); info.writeUInt16BE(bs, 2)
  // 20 bits rate, 3 bits channels-1, 5 bits depth-1, 36 bits sample count
  info.writeUInt32BE(((SR << 12) | (0 << 9) | (15 << 4)) >>> 0, 10); info.writeUInt32BE(x.length, 14)
  out.push(Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), info)
  for (let f = 0; f * bs < x.length; f++) {
    const s = x.subarray(f * bs, (f + 1) * bs)
    const num = f < 128 ? [f] : f < 2048 ? [0xc0 | (f >> 6), 0x80 | (f & 63)] : [0xe0 | (f >> 12), 0x80 | ((f >> 6) & 63), 0x80 | (f & 63)]
    const h = Buffer.from([0xff, 0xf8, 0x79, 0x08, ...num, (s.length - 1) >> 8, (s.length - 1) & 255])
    const body = Buffer.alloc(1 + s.length * 2)
    body[0] = 0x02
    s.forEach((v, i) => body.writeInt16BE(v, 1 + i * 2))
    const fr = Buffer.concat([h, Buffer.from([crc(h, 0x07, 8)]), body]), c = Buffer.alloc(2)
    c.writeUInt16BE(crc(fr, 0x8005, 16))
    out.push(fr, c)
  }
  return Buffer.concat(out)
}

test('MP3 with tags, AAC and FLAC: import, read tags, analyse a full-length song, play', async ({ page }) => {
  test.setTimeout(90_000)
  await open(page)
  const x = song(180, 123)
  const aac = Buffer.from(await page.evaluate(async () => {
    // The app's own AAC recording doubles as a real M4A file.
    const e = (window as any).dj.engine, o = e.ctx.createOscillator(), d = e.ctx.createMediaStreamDestination()
    o.connect(d); o.start()
    const r = new MediaRecorder(d.stream, { mimeType: 'audio/mp4' }), parts: Blob[] = []
    r.ondataavailable = (v) => parts.push(v.data)
    r.start(); await new Promise((k) => setTimeout(k, 1500))
    await new Promise((k) => { r.onstop = k; r.stop() })
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())]
  }))
  const files = [
    { name: 'a.mp3', mimeType: 'audio/mpeg', buffer: mp3(x, { TIT2: 'Björk Test', TPE1: 'Señor Beat', TALB: 'Album X' }) },
    { name: 'b.flac', mimeType: 'audio/flac', buffer: flac(x.subarray(0, 30 * SR)) },
    { name: 'c.m4a', mimeType: 'audio/mp4', buffer: aac },
    { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is not music') },
  ]
  const pick = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add music' }).first().click()
  await (await pick).setFiles(files)
  const t0 = Date.now()
  await expect.poll(() => state<number>(page, "s.tracks.filter(t => t.analysis !== 'pending').length"), { timeout: 25_000 }).toBe(4)
  const tr = await state<any[]>(page, 's.tracks.map(t => ({ title: t.title, artist: t.artist, album: t.album, bpm: t.bpm, dur: t.duration, a: t.analysis, err: t.error, fmt: t.format, c: t.gridConfidence }))')
  console.log(`all analysed in ${((Date.now() - t0) / 1000).toFixed(1)} s`, tr)
  expect(tr[0]).toMatchObject({ title: 'Björk Test', artist: 'Señor Beat', album: 'Album X', a: 'done' })
  expect(tr[0].bpm).toBeCloseTo(123, 1)
  expect(tr[0].dur).toBeCloseTo(180, 0)
  expect(tr[1]).toMatchObject({ title: 'b', a: 'done' })
  expect(tr[1].bpm).toBeCloseTo(123, 1)
  expect(tr[2].a).toBe('done')
  expect(tr[3]).toMatchObject({ a: 'failed', err: 'This browser cannot decode the file.' })
  const t1 = Date.now()
  await loadDecks(page, 'Björk Test')
  const ms = Date.now() - t1
  console.log(`3-minute MP3 on the deck in ${ms} ms`)
  expect(ms).toBeLessThan(4000)
  await loadDecks(page, undefined, 'b')
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
  await page.getByRole('button', { name: 'Play, deck 2' }).click()
  await page.waitForTimeout(500)
  expect((await status(page, 0)).pos).toBeGreaterThan(0.2)
  expect((await status(page, 1)).pos).toBeGreaterThan(0.2)
})
