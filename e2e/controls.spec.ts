import { expect, test } from '@playwright/test'
import { addFiles, drag, loadDecks, open, spectrum, state, tones, wav } from './helpers'

const F = [60, 1000, 8000]
test.beforeEach(async ({ page }) => {
  await open(page)
  await page.evaluate(() => { const dj = (window as any).dj; dj.set((s: any) => ({ settings: { ...s.settings, autoGain: false } })) })
  await addFiles(page, [{ name: 'Tones.wav', buffer: tones() }])
  await loadDecks(page, 'Tones')
  await page.getByRole('button', { name: 'Play, deck 1' }).click()
})

test('each EQ knob removes its own band and leaves the others', async ({ page }) => {
  const base = await spectrum(page, F)
  // 1 kHz is 1.3 octaves under the 2.5 kHz split, so a 24 dB/octave crossover leaves it about 31 dB down.
  for (const [i, n] of ['Low', 'Mid', 'High'].entries()) {
    await drag(page, `${n} EQ, channel 1`, 0, 120)
    const now = await spectrum(page, F)
    F.forEach((_, k) => (k === i ? expect(base[k] - now[k]).toBeGreaterThan(30) : expect(Math.abs(base[k] - now[k])).toBeLessThan(1.5)))
    await page.getByRole('slider', { name: `${n} EQ, channel 1` }).dblclick()
    expect(Math.abs((await spectrum(page, F))[i] - base[i])).toBeLessThan(0.7)
  }
})

test('filter, gain, fader, crossfader and master act on the sound', async ({ page }) => {
  const base = await spectrum(page, F)
  await drag(page, 'Filter, channel 1', 0, 60)
  let now = await spectrum(page, F)
  expect(base[2] - now[2]).toBeGreaterThan(20)
  expect(Math.abs(base[0] - now[0])).toBeLessThan(2)
  await page.getByRole('slider', { name: 'Filter, channel 1' }).dblclick()
  await drag(page, 'Filter, channel 1', 0, -70)
  now = await spectrum(page, F)
  expect(base[0] - now[0]).toBeGreaterThan(20)
  await page.getByRole('slider', { name: 'Filter, channel 1' }).dblclick()

  await drag(page, 'Gain, channel 1', 0, 40)
  now = await spectrum(page, F)
  expect(base[1] - now[1]).toBeGreaterThan(5)
  await page.getByRole('slider', { name: 'Gain, channel 1' }).dblclick()

  await drag(page, 'Volume, channel 1', 0, 130)
  now = await spectrum(page, F)
  expect(base[1] - now[1]).toBeGreaterThan(5)
  await drag(page, 'Volume, channel 1', 0, -400)

  await drag(page, 'Crossfader', 260, 0)
  now = await spectrum(page, F)
  expect(base[1] - now[1]).toBeGreaterThan(80) // fully to B: deck 1 is silent
  await page.getByRole('slider', { name: 'Crossfader', exact: true }).dblclick()
  expect(Math.abs((await spectrum(page, F))[1] - base[1])).toBeLessThan(0.7)

  // Master volume is after the recording tap by design, so measure the output gain itself.
  const g = () => page.evaluate(() => (window as any).dj.engine.volume.gain.value)
  const g0 = await g()
  await drag(page, 'Master', 0, 60)
  await page.waitForTimeout(150)
  expect(await g()).toBeLessThan(g0 * 0.6)
})

test('tempo fader changes pitch only when key lock is off', async ({ page }) => {
  // Peak near 1 kHz
  const peak = () => page.evaluate(async () => {
    const a = (window as any).__an, e = (window as any).dj.engine
    await new Promise((r) => setTimeout(r, 700))
    const d = new Float32Array(a.frequencyBinCount)
    a.getFloatFrequencyData(d)
    let b = 0, m = -999
    const k = a.fftSize / e.ctx.sampleRate
    for (let i = Math.round(850 * k); i < 1150 * k; i++) if (d[i] > m) (m = d[i]), (b = i)
    return b / k
  })
  await spectrum(page, F)
  await drag(page, 'Tempo, deck 1', 0, 200)
  expect(await state<number>(page, 's.decks[0].tempo')).toBeCloseTo(1.08, 3)
  expect(Math.abs((await peak()) - 1000)).toBeLessThan(8)
  await page.getByRole('button', { name: 'Key lock' }).first().click()
  expect(Math.abs((await peak()) - 1080)).toBeLessThan(8)
})

test('headphones: cue is pre-fader, separate from master, and split mode is truly two feeds', async ({ page }) => {
  await page.getByRole('button', { name: 'Headphone cue, channel 1' }).click()
  await drag(page, 'Volume, channel 1', 0, 500) // fader shut: master silent, cue still live
  const measure = (tap: string) => page.evaluate(async (tap) => {
    const e = (window as any).dj.engine
    const a = e.ctx.createAnalyser()
    a.fftSize = 8192
    ;(tap === 'phones' ? e.phones : e.volume).connect(a)
    await new Promise((r) => setTimeout(r, 350))
    const d = new Float32Array(a.fftSize)
    a.getFloatTimeDomainData(d)
    return Math.sqrt(d.reduce((s: number, v: number) => s + v * v, 0) / d.length)
  }, tap)
  expect(await measure('volume')).toBeLessThan(0.0005)
  expect(await measure('phones')).toBeGreaterThan(0.05)

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByText('DJ splitter cable').click()
  await page.getByRole('button', { name: 'Close' }).click()
  expect(await state(page, 's.settings.output')).toBe('split')
  // Read left and right right at the merger feeding the output.
  const lr = await page.evaluate(async () => {
    const e = (window as any).dj.engine
    const orig = e.ctx.createChannelMerger.bind(e.ctx)
    let m: any
    e.ctx.createChannelMerger = (n: number) => (m = orig(n))
    await e.router.apply('split')
    const s = e.ctx.createChannelSplitter(2)
    m.connect(s)
    const an = [0, 1].map((i) => { const a = e.ctx.createAnalyser(); a.fftSize = 8192; s.connect(a, i); return a })
    await new Promise((r) => setTimeout(r, 350))
    return an.map((a) => { const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((x, v) => x + v * v, 0) / d.length) })
  })
  expect(lr[0]).toBeLessThan(0.0005)
  expect(lr[1]).toBeGreaterThan(0.03)
})

test('library preview goes to the headphone bus and never into the recording', async ({ page }) => {
  await addFiles(page, [{ name: 'Tones.wav', buffer: tones() }, { name: 'High.wav', buffer: wav(20, (t) => 0.4 * Math.sin(2 * Math.PI * 5000 * t)) }])
  const before = await spectrum(page, [1000, 5000])
  await page.getByRole('button', { name: 'Preview High' }).click()
  await expect(page.getByRole('button', { name: 'Stop preview' })).toBeVisible()
  const after = await spectrum(page, [1000, 5000])
  expect(Math.abs(after[0] - before[0])).toBeLessThan(1) // deck keeps playing
  expect(after[1]).toBeLessThan(-80)
  const cue = await page.evaluate(async () => {
    const e = (window as any).dj.engine
    const a = e.ctx.createAnalyser()
    a.fftSize = 8192
    e.phones.connect(a)
    await new Promise((r) => setTimeout(r, 400))
    const d = new Float32Array(a.frequencyBinCount)
    a.getFloatFrequencyData(d)
    return d[Math.round((5000 * 8192) / e.ctx.sampleRate)]
  })
  expect(cue).toBeGreaterThan(-40)
})

test('every effect switch changes the master, and routing to the other deck does not', async ({ page }) => {
  await page.getByRole('tab', { name: /Effects/ }).click()
  const shape = () => page.evaluate(async () => {
    const e = (window as any).dj.engine
    const a = (window as any).__t ??= (() => { const n = e.ctx.createAnalyser(); n.fftSize = 32768; n.smoothingTimeConstant = 0; e.recorder.source.connect(n); return n })()
    await new Promise((r) => setTimeout(r, 900))
    const d = new Float32Array(a.frequencyBinCount)
    a.getFloatFrequencyData(d)
    return [...d].map((v) => Math.max(-100, v))
  })
  // Only bins that carry sound in either take: echoes change the level of a steady tone, not its spread.
  const dist = (a: number[], b: number[]) => {
    const live = a.map((_, i) => i).filter((i) => Math.max(a[i], b[i]) > -65)
    return live.reduce((s, i) => s + Math.abs(a[i] - b[i]), 0) / live.length
  }
  await page.waitForTimeout(500)
  const base = await shape()
  const noise = dist(base, await shape())
  for (const n of ['Echo', 'Delay', 'Reverb', 'Flanger', 'Phaser', 'High-pass', 'Low-pass', 'Bitcrusher']) {
    const unit = page.getByRole('article', { name: n })
    await unit.getByRole('button', { name: n, exact: true }).click()
    const on = dist(base, await shape())
    expect(on, n).toBeGreaterThan(noise + 0.3)
    await unit.getByRole('button', { name: '1', exact: true }).click() // now deck 2 only
    await page.waitForTimeout(n === 'Reverb' || n === 'Echo' || n === 'Delay' ? 3500 : 200)
    expect(dist(base, await shape()), n + ' routed away').toBeLessThan(noise + 0.35)
    await unit.getByRole('button', { name: n, exact: true }).click()
  }
})
