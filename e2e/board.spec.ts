import { expect, test, type Page } from '@playwright/test'
import { addFiles, beeps, loadDecks, open, spectrum, state, status, tones } from './helpers'

const btn = (p: Page, name: string | RegExp) => p.getByRole('button', { name, exact: typeof name === 'string' })
const dial = (p: Page, name: string) => p.getByRole('slider', { name, exact: true })
const deck = <T,>(p: Page, d: 0 | 1, f: string) => state<T>(p, `s.decks[${d}].${f}`)
/** Loads two songs in the software, then shows the board. */
async function board(page: Page, a = beeps(120, 1000, 90), b = beeps(124, 500, 90)) {
  await page.setViewportSize({ width: 1440, height: 960 })
  const errors = await open(page)
  await addFiles(page, [{ name: 'Alpha.wav', buffer: a }, { name: 'Bravo.wav', buffer: b }])
  await loadDecks(page, 'Alpha', 'Bravo')
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(page.getByRole('group', { name: 'DJControl Inpulse 300 MK2' })).toBeVisible()
  return errors
}
async function hold(page: Page, name: string | RegExp, ms: number, during?: () => Promise<void>) {
  await btn(page, name).hover()
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await during?.()
  await page.mouse.up()
}
async function shift(page: Page, name: string | RegExp) {
  await page.keyboard.down('Shift')
  await btn(page, name).click()
  await page.keyboard.up('Shift')
}

test('every knob, fader and button on the board changes something', async ({ page }) => {
  const errors = await board(page)
  const snap = () => page.evaluate(() => {
    const { get, engine } = (window as any).dj
    const s = get()
    const deck = (k: any) => ({ ...k, wave: 0, track: k.track && { id: k.track.id, cue: k.track.cue, hot: k.track.hotCues, loop: k.track.loop } })
    return JSON.stringify([s.decks.map(deck), s.mixer, s.racks, s.guide, s.view, s.selected, s.browse, s.dock, s.look, s.shift, engine.status.map((x: any) => Math.round(x.pos * 5))])
  })
  await page.evaluate(() => (window as any).dj.engine.send({ t: 'seek', d: 0, pos: 10.3 }))
  await page.evaluate(() => (window as any).dj.engine.send({ t: 'seek', d: 1, pos: 10.3 }))
  await page.waitForTimeout(150)
  const dead: string[] = []
  const sliders = await page.locator('.hw [role=slider]').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')!))
  expect(sliders.length).toBe(2 * 9 + 3)
  for (const n of sliders) {
    const was = await snap()
    const b = (await dial(page, n).boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 - 14, b.y + b.height / 2 + 16, { steps: 3 })
    await page.mouse.up()
    if ((await snap()) === was) dead.push(n)
  }
  const buttons = await page.locator('.hw button').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')!))
  expect(buttons.length).toBe(2 * 24 + 3)
  for (const [i, n] of buttons.entries()) {
    const was = await snap()
    const b = page.locator('.hw button').nth(i)
    await b.hover()
    await page.mouse.down()
    await page.waitForTimeout(120)
    const now = await snap()
    await page.mouse.up()
    await page.waitForTimeout(60)
    if (now === was && (await snap()) === was) dead.push(n)
  }
  expect(dead).toEqual([])
  expect(errors).toEqual([])
})

test('SHIFT functions follow the manual', async ({ page }) => {
  await board(page)
  await btn(page, 'Play or pause, deck 1').click()
  await page.waitForTimeout(500)
  await btn(page, 'Loop on, deck 1').click()
  await page.waitForTimeout(150)
  const len = async () => { const s = await status(page, 0); return s.loopEnd - s.loopStart }
  expect(await len()).toBeCloseTo(2, 2)
  await shift(page, 'Loop in, deck 1')
  await page.waitForTimeout(100)
  expect(await len()).toBeCloseTo(1, 2)
  // SHIFT clicked with the mouse counts for one button
  await btn(page, 'Shift, deck 1').click()
  expect(await state(page, 's.shift')).toEqual([true, false])
  await btn(page, 'Loop out, deck 1').click()
  await page.waitForTimeout(100)
  expect(await len()).toBeCloseTo(2, 2)
  expect(await state(page, 's.shift')).toEqual([false, false])
  // While looping, OUT then the wheel moves the end of the loop
  await btn(page, 'Loop out, deck 1').click()
  expect(await deck(page, 0, 'loopEdit')).toBe('out')
  const w = (await page.getByLabel('Jog wheel, deck 1').boundingBox())!
  const cx = w.x + w.width / 2, cy = w.y + w.height / 2, r = w.width * 0.35
  await page.mouse.move(cx + r, cy)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(cx + r * Math.cos(i * 0.1), cy + r * Math.sin(i * 0.1))
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await len()).toBeGreaterThan(2.05)
  await btn(page, 'Loop on, deck 1').click()
  await page.waitForTimeout(100)
  expect([(await status(page, 0)).loopOn, await deck(page, 0, 'loopEdit')]).toEqual([false, null])

  const range = await deck<number>(page, 0, 'range')
  await shift(page, 'Quantize, deck 1')
  expect([await deck<number>(page, 0, 'range') > range, await deck(page, 0, 'quantize')]).toEqual([true, true])
  await shift(page, 'Slip, deck 1')
  expect([await deck(page, 0, 'vinyl'), await deck(page, 0, 'slip')]).toEqual([false, false])
  const fx = await state<string>(page, 's.racks[0].slots[0].id')
  await shift(page, 'Effects on, deck 1')
  expect(await state(page, 's.racks[0].slots[0].id')).not.toBe(fx)
  await shift(page, 'Cue, deck 1')
  await page.waitForTimeout(100)
  const s = await status(page, 0)
  expect([s.playing, s.pos]).toEqual([false, 0])
})

test('all eight pad modes do what the board does', async ({ page }) => {
  await board(page, tones(90))
  const pad = (i: number) => new RegExp(`^Pad ${i}, deck 1`)
  const modeKey = (n: string) => `${n} pads, deck 1`
  await btn(page, 'Play or pause, deck 1').click()
  await page.waitForTimeout(400)
  await page.evaluate(() => { const { engine } = (window as any).dj; engine.send({ t: 'grid', d: 0, grid: { bpm: 120, anchor: 0 } }); const s = (window as any).dj.get(); const grid = { bpm: 120, anchor: 0 }; (window as any).dj.set({ tracks: s.tracks.map((t: any) => (t.id === s.decks[0].track.id ? { ...t, bpm: 120, grid } : t)), decks: s.decks.map((d: any, i: number) => (i ? d : { ...d, track: { ...d.track, bpm: 120, grid } })) }) })
  // 1 hot cue
  await btn(page, pad(1)).click()
  const cue = await deck<number>(page, 0, 'track.hotCues[0].pos')
  // 5 TonePlay: 1 kHz two semitones up is 1122 Hz
  await shift(page, modeKey('HOT CUE'))
  expect(await deck(page, 0, 'padMode')).toBe('tone')
  await btn(page, pad(3)).click()
  let f = await spectrum(page, [1000, 1122.5])
  expect(f[1] - f[0]).toBeGreaterThan(20)
  expect((await status(page, 0)).pos).toBeLessThan(cue + 3)
  await btn(page, pad(1)).click()
  f = await spectrum(page, [1000, 1122.5])
  expect(f[0] - f[1]).toBeGreaterThan(20)
  // 2 loop, held
  await btn(page, modeKey('LOOP')).click()
  await hold(page, pad(6), 400, async () => { const s = await status(page, 0); expect(s.loopEnd - s.loopStart).toBeCloseTo(1, 2) })
  await page.waitForTimeout(80)
  expect((await status(page, 0)).loopOn).toBe(false)
  // 6 effects
  await shift(page, modeKey('LOOP'))
  await btn(page, pad(2)).click()
  expect(await state(page, 's.racks[0]')).toMatchObject({ on: true, slots: [{ on: false }, { on: true }, { on: false }] })
  await btn(page, pad(2)).click()
  // 3 slicer
  await btn(page, modeKey('SLICER')).click()
  await hold(page, pad(4), 300, async () => { const s = await status(page, 0); expect([s.loopEnd - s.loopStart, s.loopOn]).toEqual([expect.closeTo(0.5, 2), true]) })
  // 7 slicer loop keeps going round
  await shift(page, modeKey('SLICER'))
  await page.waitForTimeout(100)
  let s = await status(page, 0)
  expect([s.loopOn, s.loopEnd - s.loopStart]).toEqual([true, expect.closeTo(4, 2)])
  const from = s.loopStart
  await hold(page, pad(2), 300, async () => expect((await status(page, 0)).loopStart).toBeCloseTo(from + 0.5, 2))
  await page.waitForTimeout(80)
  s = await status(page, 0)
  expect([s.loopOn, s.loopStart]).toEqual([true, expect.closeTo(from, 2)])
  // 8 beat jump
  await shift(page, modeKey('SAMPLER'))
  await page.waitForTimeout(100)
  expect((await status(page, 0)).loopOn).toBe(false)
  const p0 = (await status(page, 0)).pos
  await btn(page, pad(8)).click()
  await page.waitForTimeout(100)
  expect((await status(page, 0)).pos - p0).toBeGreaterThan(3.9)
  // SHIFT + pad deletes a hot cue
  await btn(page, modeKey('HOT CUE')).click()
  await shift(page, pad(1))
  expect(await deck(page, 0, 'track.hotCues[0]')).toBeNull()
})

test('sampling the song puts what is playing on a pad, played from the keyboard', async ({ page }) => {
  await board(page)
  await btn(page, 'Play or pause, deck 1').click()
  await page.waitForTimeout(2600)
  await page.keyboard.press('g')
  await expect(page.getByText(/4 beats sampled to pad 1 on deck 1/)).toBeVisible()
  expect(await deck(page, 0, 'padMode')).toBe('sampler')
  const len = await page.evaluate(() => (window as any).dj.engine.sampler.buffers[0].duration)
  expect(len).toBeCloseTo(2, 2)
  // Its first beat sits right at the start of the sample.
  const first = await page.evaluate(() => { const x = (window as any).dj.engine.sampler.buffers[0].getChannelData(0); return x.findIndex((v: number) => Math.abs(v) > 0.05) / 44100 })
  expect(first).toBeLessThan(0.02)
  await btn(page, 'Play or pause, deck 1').click()
  await page.keyboard.press('1')
  expect(await state(page, 's.samplesPlaying[0]')).toBe(true)
  await page.keyboard.press('Shift+Digit1')
  expect(await state(page, 's.samplesPlaying[0]')).toBe(false)
})

test('beatmatch guide points the right way', async ({ page }) => {
  await board(page)
  await btn(page, 'Play or pause, deck 1').click()
  await page.waitForTimeout(300)
  const on = () => page.locator('.hw-guides').nth(1).evaluate((e) => (e as HTMLElement).dataset.on!)
  // Deck 2 is 124 BPM against 120: move the fader up, to slow it down.
  await expect.poll(on).toContain('slower')
  await page.evaluate(() => (window as any).dj.set((s: any) => ({ decks: s.decks.map((d: any, i: number) => (i ? { ...d, tempo: 0.95 } : d)) })))
  await expect.poll(on).toContain('faster')
  await btn(page, 'Sync, deck 2').click()
  await btn(page, 'Play or pause, deck 2').click()
  await expect.poll(on, { timeout: 4000 }).toBe('none')
  // Nudged late: the wheel has to go forward.
  await btn(page, 'Sync, deck 2').click()
  await page.evaluate(() => { const { engine } = (window as any).dj; engine.send({ t: 'seek', d: 1, pos: engine.renderPosition(1) - 0.07 }) })
  await expect.poll(on).toContain('fwd')
  await page.evaluate(() => { const { engine } = (window as any).dj; engine.send({ t: 'seek', d: 1, pos: engine.renderPosition(1) + 0.14 }) })
  await expect.poll(on).toContain('rev')
  await btn(page, 'Beatmatch guide').click()
  await expect.poll(on).not.toContain('rev')
})

test('browser, assistant and load work without the software showing', async ({ page }) => {
  await board(page)
  const enc = page.getByRole('spinbutton', { name: 'Browser' })
  await page.evaluate(() => (window as any).dj.set({ selected: [] }))
  await enc.hover()
  await page.mouse.wheel(0, 100)
  const a = await state<string[]>(page, 's.selected')
  await page.mouse.wheel(0, 100)
  const b = await state<string[]>(page, 's.selected')
  expect(a.length + b.length).toBe(2)
  expect(a).not.toEqual(b)
  await enc.click()
  await page.mouse.wheel(0, 100)
  expect(await state(page, 's.view.kind')).toBe('favorites')
  await page.keyboard.down('Shift')
  await enc.click()
  await page.keyboard.up('Shift')
  expect(await state(page, 's.view.kind')).toBe('all')
  await btn(page, 'Assistant').click()
  expect(await state(page, 's.view.kind')).toBe('match')
  await expect(page.locator('.bl-pick')).toContainText('Suggested')
  await btn(page, 'Load deck 2').click()
  await expect.poll(() => deck(page, 1, 'track.id')).toBe((await state<string[]>(page, 's.selected'))[0])
})
