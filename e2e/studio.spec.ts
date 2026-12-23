import { expect, test, type Page } from '@playwright/test'
import { addFiles, badLayout, beeps, loadDecks, open, padMode, spectrum, state, status, tones } from './helpers'

const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const layout = (p: Page, v: string) => p.getByLabel('Window layout').selectOption(v)

for (const [width, height] of [[1200, 640], [1440, 900], [1920, 1040]])
  test(`every window layout fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const errors = await open(page)
    await addFiles(page, [{ name: 'Someone - A fairly long track name to test cutting.wav', buffer: beeps(120, 1000, 60) }, { name: 'Two.wav', buffer: beeps(126, 500, 60) }])
    await loadDecks(page, 'A fairly long track name to test cutting', 'Two')
    for (const v of ['horizontal', 'vertical', 'samplers', 'browser', 'prepare']) {
      await layout(page, v)
      await page.waitForTimeout(150)
      expect.soft(await badLayout(page, false), v).toEqual([])
      const list = (await page.locator('.dock').boundingBox())!
      expect.soft(list.height, v + ' song list').toBeGreaterThan(height < 700 ? 60 : 150)
    }
    await layout(page, 'horizontal')
    for (const m of ['Loop roll', 'Slicer', 'Sampler', 'TonePlay', 'Effects', 'Slicer loop', 'Beat jump', 'Hot cue']) {
      await padMode(page, 1, m)
      expect.soft(await badLayout(page, false), m).toEqual([])
    }
    // Hiding the mixer and effects gives the room to the decks and the list.
    const wide = async () => [(await page.getByRole('region', { name: 'Deck 1' }).boundingBox())!.width, (await page.locator('.dock').boundingBox())!.height]
    const [w0, h0] = await wide()
    await btn(page, 'Show mixer').click()
    await btn(page, 'Show effects').click()
    const [w1, h1] = await wide()
    expect(w1 - w0).toBeGreaterThan(80)
    expect(h1 - h0).toBeGreaterThan(50)
    expect(errors).toEqual([])
  })

test('key arrows move the song by a semitone and leave its speed alone', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: tones(60) }])
  await loadDecks(page, 'One')
  await btn(page, 'Play, deck 1').click()
  await btn(page, 'Key up, deck 1').click()
  await btn(page, 'Key up, deck 1').click()
  expect(await state(page, 's.decks[0].keyShift')).toBe(2)
  let f = await spectrum(page, [1000, 1122.5])
  expect(f[1] - f[0]).toBeGreaterThan(20)
  const [p0, t0] = await page.evaluate(() => { const e = (window as any).dj.engine; return [e.status[0].pos, e.ctx.currentTime] })
  await page.waitForTimeout(1000)
  const [p1, t1] = await page.evaluate(() => { const e = (window as any).dj.engine; return [e.status[0].pos, e.ctx.currentTime] })
  expect(Math.abs(p1 - p0 - (t1 - t0))).toBeLessThan(0.03)
  await btn(page, 'Key shift 2, deck 1').click()
  f = await spectrum(page, [1000, 1122.5])
  expect(f[0] - f[1]).toBeGreaterThan(20)
})

test('effect racks: each effect has its own switch and knob, and the deck buttons decide where it is heard', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: tones(60) }])
  await loadDecks(page, 'One')
  await btn(page, 'Play, deck 1').click()
  await page.getByLabel('Effect 1, rack 1').selectOption('lpf')
  const highs = async () => (await spectrum(page, [8000], 500))[0]
  const dry = await highs()
  await page.getByRole('slider', { name: 'Dry/wet, rack 1' }).focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight')
  await btn(page, 'Low-pass on, rack 1').click()
  expect(await state(page, 's.racks[0].on')).toBe(true)
  expect(dry - (await highs())).toBeGreaterThan(6)
  await btn(page, 'Rack 1 on deck 1').click()
  expect(Math.abs((await highs()) - dry)).toBeLessThan(1)
  await btn(page, 'Rack 1 on the whole mix').click()
  expect(dry - (await highs())).toBeGreaterThan(6)
  await btn(page, 'Rack 1 on').click()
  expect(Math.abs((await highs()) - dry)).toBeLessThan(1)
  // Rack 2 can work on deck 1 as well.
  await page.getByLabel('Effect 1, rack 2').selectOption('lpf')
  await btn(page, 'Low-pass on, rack 2').click()
  expect(Math.abs((await highs()) - dry)).toBeLessThan(1)
  await btn(page, 'Rack 2 on deck 1').click()
  expect(dry - (await highs())).toBeGreaterThan(3)
})

test('deck details: cut buttons, time, hot cue cross, beat jump, menu, suggestions', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: tones(60) }, { name: 'Two.wav', buffer: beeps(120, 1000, 60) }])
  await loadDecks(page, 'One', 'Two')
  await btn(page, 'Play, deck 1').click()
  const [on] = await spectrum(page, [60])
  await btn(page, 'Cut low, channel 1').click()
  expect(on - (await spectrum(page, [60], 500))[0]).toBeGreaterThan(30)
  await btn(page, 'Cut low, channel 1').click()
  expect(await state(page, 's.mixer.eq[0][0]')).toBe(0)

  await expect(page.locator('.sd-time .big').nth(1)).toHaveText('01:00')
  await btn(page, 'Time remaining, deck 2').click()
  await expect(page.locator('.sd-time .big').nth(1)).toHaveText('00:00')

  await page.getByRole('button', { name: /^Pad 1, deck 2/ }).click()
  expect(await state(page, '!!s.decks[1].track.hotCues[0]')).toBe(true)
  await page.locator('.sd[data-deck="1"] .pad-x').click()
  expect(await state(page, '!!s.decks[1].track.hotCues[0]')).toBe(false)

  await btn(page, 'Previous pad mode, deck 2').click()
  expect(await state(page, 's.decks[1].padMode')).toBe('jump')
  await page.getByRole('button', { name: /^Pad 6, deck 2/ }).click()
  await expect.poll(() => status(page, 1).then((s) => s.pos)).toBeCloseTo(2, 1)

  await page.getByLabel('Deck 2 menu').selectOption('grid')
  await expect(page.getByRole('region', { name: 'Deck 2' }).getByRole('button', { name: 'Tap' })).toBeVisible()
  await page.getByLabel('Deck 2 menu').selectOption('eject')
  await expect.poll(() => state(page, 's.decks[1].track')).toBeNull()

  await btn(page, 'Suggest songs').click()
  await expect(page.getByRole('button', { name: /^Goes with/ })).toBeVisible()
  await btn(page, 'Bigger list').click()
  expect(await state(page, 's.look.row')).toBe(30)
})

test('the board and this window show the same thing', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?test&view=board')
  const [soft] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open software in a new window' }).click()])
  await soft.setViewportSize({ width: 1440, height: 900 })
  await expect(soft.getByLabel('Window layout')).toBeVisible()
  await btn(page, 'Effects on, deck 1').click()
  await expect(btn(soft, 'Rack 1 on')).toHaveAttribute('aria-pressed', 'true')
  await expect(btn(soft, 'Echo on, rack 1')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('slider', { name: 'Effect beat, deck 1' }).focus()
  await page.keyboard.press('ArrowRight')
  const want = await state<number>(page, 's.racks[0].beat')
  expect(want).toBeGreaterThan(0.5)
  expect(await state(page, 's.racks[0].slots.map((x) => x.p)')).toEqual([want, want, want])
  await btn(page, 'SAMPLER pads, deck 2').click()
  await expect(soft.getByLabel('Pad mode, deck 2', { exact: true })).toHaveValue('sampler')
  await btn(soft, 'Headphone cue, channel 1').click()
  await expect(btn(page, 'Headphones, deck 1')).toHaveAttribute('aria-pressed', 'true')
  await soft.getByRole('slider', { name: 'Crossfader', exact: true }).focus()
  await soft.keyboard.press('ArrowLeft')
  await expect(page.getByRole('slider', { name: 'Crossfader' })).toHaveAttribute('aria-valuenow', /-/)
})
