import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { addFiles, beeps, loadDecks, open, SR, status } from './helpers'

/** Times at which a tone burst of `hz` starts, using a sliding single-frequency detector. */
function hits(x: Float32Array, sr: number, hz: number) {
  const w = Math.round(sr * 0.004)
  const hop = Math.round(sr * 0.0005)
  const lev: number[] = []
  for (let o = 0; o + w < x.length; o += hop) {
    let a = 0, b = 0
    for (let i = 0; i < w; i++) {
      const p = (2 * Math.PI * hz * (o + i)) / sr
      a += x[o + i] * Math.cos(p)
      b += x[o + i] * Math.sin(p)
    }
    lev.push(Math.hypot(a, b) / w)
  }
  const top = lev.reduce((m, v) => Math.max(m, v), 0)
  const out: number[] = []
  for (let i = 1; i < lev.length; i++) if (lev[i] >= top * 0.4 && lev[i - 1] < top * 0.4 && (!out.length || (i * hop) / sr - out[out.length - 1] > 0.1)) out.push((i * hop) / sr)
  return out
}

test('two songs at different tempos, synced and recorded: beats coincide in the exported file', async ({ page }) => {
  const errors = await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(124, 1000, 60, 0.31) }, { name: 'Two.wav', buffer: beeps(130, 3000, 60, 0.12) }])
  await loadDecks(page, 'One', 'Two')
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
  await page.getByRole('button', { name: 'Sync, deck 2' }).click()
  await page.getByRole('button', { name: 'Play, deck 2' }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Record' }).click()
  await page.waitForTimeout(3000)
  // Pause and resume: the gap must not be in the file.
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.waitForTimeout(3000)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await page.getByRole('tab', { name: 'Recordings' }).click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  const file = readFileSync(await (await dl).path())
  expect(file.toString('ascii', 0, 4)).toBe('RIFF')
  const sr = file.readUInt32LE(24)
  const n = (file.length - 44) / 4
  expect(file.readUInt32LE(40)).toBe(file.length - 44)
  expect(n / sr).toBeGreaterThan(5.6)
  expect(n / sr).toBeLessThan(6.9)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = file.readInt16LE(44 + i * 4) / 32768
  const a = hits(x, sr, 1000)
  // The recording can stop in the middle of a hit, when only one song's is long enough to be found.
  const b = hits(x, sr, 3000).filter((t) => t < n / sr - 0.03)
  expect(a.length).toBeGreaterThan(9)
  expect(b.length).toBeGreaterThan(9)
  const gaps = b.map((t) => Math.min(...a.map((u) => Math.abs(u - t)))).sort((p, q) => p - q)
  console.log('worst beat gap', (gaps[gaps.length - 1] * 1000).toFixed(1), 'ms over', b.length, 'beats; tempo B', (await status(page, 1)).tempo.toFixed(4))
  expect(gaps[gaps.length - 1]).toBeLessThan(0.013) // key lock may shift a hit by a few ms
  expect(errors).toEqual([])
})

test('compressed recording works and plays back', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(124, 1000, 20) }])
  await loadDecks(page, 'One')
  await page.getByRole('button', { name: 'Settings' }).click()
  const sel = page.getByLabel('Recording format')
  const ids = await sel.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))
  expect(ids.length).toBeGreaterThan(1)
  await sel.selectOption(ids[1])
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
  await page.getByRole('button', { name: 'Record' }).click()
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  const r = await page.evaluate(async () => {
    const dj = (window as any).dj
    while (!dj.get().recordings.length) await new Promise((f) => setTimeout(f, 50))
    const rec = dj.get().recordings[0]
    const buf = await dj.engine.ctx.decodeAudioData(await rec.blob.arrayBuffer())
    return { ext: rec.ext, sec: buf.duration, peak: Math.max(...buf.getChannelData(0).map(Math.abs)) }
  })
  console.log(r)
  expect(r.sec).toBeGreaterThan(2)
  expect(r.peak).toBeGreaterThan(0.1)
})

test('decks play at the same time without audio gaps while the interface is busy', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(124, 1000, 60) }, { name: 'Two.wav', buffer: beeps(124, 3000, 60) }])
  await loadDecks(page, 'One', 'Two')
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
  await page.getByRole('button', { name: 'Play, deck 2' }).click()
  const r = await page.evaluate(async () => {
    const dj = (window as any).dj
    const gaps: number[] = []
    let last = performance.now()
    let run = true
    const f = (t: number) => { gaps.push(t - last); last = t; if (run) requestAnimationFrame(f) }
    requestAnimationFrame(f)
    const t0 = dj.engine.ctx.currentTime
    const p0 = dj.engine.status[0].pos
    const tabs = [...document.querySelectorAll<HTMLElement>('.dock [role=tab]')]
    for (let i = 0; i < 24; i++) {
      tabs[i % tabs.length].click()
      dj.set({ zoom: 60 + ((i * 37) % 300) })
      await new Promise((r) => setTimeout(r, 120))
    }
    run = false
    await new Promise((r) => setTimeout(r, 100))
    return { audio: dj.engine.ctx.currentTime - t0, track: dj.engine.status[0].pos - p0, frame: gaps.sort((a, b) => a - b)[gaps.length >> 1], p95: gaps[Math.floor(gaps.length * 0.95)] }
  })
  console.log('median frame', r.frame.toFixed(1), 'ms, p95', r.p95.toFixed(1), 'ms')
  expect(Math.abs(r.audio - r.track)).toBeLessThan(0.06)
  expect(r.frame).toBeLessThan(34)
})
void SR
