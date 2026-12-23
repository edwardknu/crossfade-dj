import { expect, test } from '@playwright/test'
import { addFiles, beeps, loadDecks, open, state, wav, padMode } from './helpers'

test('kits load on either deck, ask before replacing your own samples, and survive a reload', async ({ page }) => {
  const errors = await open(page)
  await page.getByRole('tab', { name: 'Sampler' }).click()
  const pick = page.getByLabel('Built-in kit')
  for (const [v, first] of [['party', 'Air horn'], ['drums', 'Deep kick'], ['transitions', 'Rise 2 bar']]) {
    await pick.selectOption(v)
    await page.getByRole('button', { name: 'Load kit on deck 2 pads' }).click()
    await expect.poll(() => state<any[]>(page, 's.samples.slice(8).map(x => x && x.kit)')).toEqual(Array(8).fill(v))
    expect(await state(page, 's.samples[8].name')).toBe(first)
  }
  expect(await state(page, 's.samples.slice(0, 8).some(Boolean)')).toBe(false)
  // Your own sample on deck 1
  await padMode(page, 1, 'Sampler')
  const fc = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /^Pad 2, deck 1/ }).click()
  await (await fc).setFiles({ name: 'Mine.wav', mimeType: 'audio/wav', buffer: wav(0.3, (t) => 0.4 * Math.sin(t * 3000)) })
  await expect.poll(() => state(page, 's.samples[1]?.name')).toBe('Mine')
  await page.getByRole('button', { name: 'Load kit on deck 1 pads' }).click()
  await expect(page.getByRole('dialog')).toContainText('may be your own')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  expect(await state(page, 's.samples[1].name')).toBe('Mine')
  await page.getByRole('button', { name: 'Load kit on deck 1 pads' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click()
  await expect.poll(() => state(page, 's.samples.every(x => x?.kit === "transitions")')).toBe(true)
  await page.waitForTimeout(300)
  // Names must be readable in full on the small deck pads.
  expect(await page.locator('.pads-sampler .btn.pad b').evaluateAll((b) => b.filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent))).toEqual([])
  await page.reload()
  await expect.poll(() => state(page, 's.samples.every(x => x?.kit === "transitions")')).toBe(true)
  expect(errors).toEqual([])
})

test('a kit loop is made at the playing tempo and lands on the beat', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(120, 9000, 60) }])
  await loadDecks(page, 'One')
  await page.evaluate(() => (window as any).dj.engine.send({ t: 'tempo', d: 0, v: 1.04 }))
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('tab', { name: 'Sampler' }).click()
  await page.getByLabel('Built-in kit').selectOption('loops')
  await page.getByRole('button', { name: 'Load kit on deck 2 pads' }).click()
  await expect(page.locator('.toasts')).toContainText('124.8 BPM')
  // Split the recording feed: deck beeps are at 9 kHz, the kick is all below 200 Hz.
  const r = await page.evaluate(async () => {
    const e = (window as any).dj.engine, c = e.ctx
    const tap = async (type: BiquadFilterType, f: number) => {
      const b = [0, 1].map(() => new BiquadFilterNode(c, { type, frequency: f }))
      e.recorder.source.connect(b[0]).connect(b[1])
      return b[1]
    }
    const m = c.createChannelMerger(2)
    ;(await tap('lowpass', 200)).connect(m, 0, 0)
    ;(await tap('highpass', 5000)).connect(m, 0, 1)
    const d = c.createMediaStreamDestination()
    void d
    const src = `registerProcessor('grab', class extends AudioWorkletProcessor { process([i]) { if (i[0]) this.port.postMessage([i[0].slice(), i[1].slice()]); return true } })`
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    const g = new AudioWorkletNode(c, 'grab', { channelCount: 2, channelCountMode: 'explicit' })
    const parts: Float32Array[][] = []
    g.port.onmessage = (v) => parts.push(v.data)
    m.connect(g).connect(c.destination)
    const pad = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Sample 4, deck 2: Kick only')!
    const tap2 = () => { for (const k of ['pointerdown', 'pointerup']) pad.dispatchEvent(new PointerEvent(k, { bubbles: true, button: 0, pointerId: 1, isPrimary: true })) }
    const beatSec = 0.5 / 1.04
    const phases = [0.01, 0.04, 0.07, 0.12, 0.5, 0.97]
    const marks: { from: number; to: number }[] = []
    const heard = () => (parts.length * 128) / c.sampleRate
    for (const p of phases) {
      // wait for the wanted point in the beat, then tap
      await new Promise<void>((done) => {
        const look = () => {
          const b = e.renderPosition(0) / 0.5
          const d = b - Math.floor(b) - p
          if (d >= 0 && d < 0.02) done()
          else setTimeout(look, 1)
        }
        look()
      })
      tap2()
      const from = heard() + beatSec * 1.6
      await new Promise((k) => setTimeout(k, 2600))
      marks.push({ from, to: heard() - 0.05 })
      tap2() // stop
      await new Promise((k) => setTimeout(k, 250))
    }
    const onsets = (ch: number, need: number) => {
      const x = new Float32Array(parts.length * 128)
      parts.forEach((p, i) => x.set(p[ch], i * 128))
      let peak = 0
      for (const v of x) peak = Math.max(peak, Math.abs(v))
      const out: number[] = []
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak * need) { out.push(i / c.sampleRate); i += c.sampleRate * 0.3 }
      return out
    }
    return { kick: onsets(0, 0.35), beep: onsets(1, 0.35), marks, phases }
  })
  const signed = (k: number) => r.beep.map((b) => k - b).reduce((x, y) => (Math.abs(y) < Math.abs(x) ? y : x)) * 1000
  const runs = r.marks.map((m, i) => ({ phase: r.phases[i], off: r.kick.filter((k) => k > m.from && k < m.to).map(signed) }))
  for (const x of runs) console.log(`tap at ${x.phase} of a beat: ${x.off.length} kicks, ${Math.min(...x.off).toFixed(1)} to ${Math.max(...x.off).toFixed(1)} ms`)
  const all = runs.flatMap((x) => x.off)
  for (const x of runs) expect(x.off.length).toBeGreaterThanOrEqual(2)
  expect(Math.max(...all.map(Math.abs))).toBeLessThan(5)
})
