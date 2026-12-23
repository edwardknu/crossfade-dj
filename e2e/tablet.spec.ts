import { expect, test, type Page } from '@playwright/test'
import { addFiles, beeps, fingers, loadDecks, open, state, status } from './helpers'

const mid = async (page: Page, role: 'slider' | 'button', name: string | RegExp) => {
  const b = (await page.getByRole(role, { name, exact: true }).first().boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2] as const
}
async function ready(page: Page) {
  const errors = await open(page)
  await page.getByRole('tab', { name: 'Library' }).tap()
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(120, 1000, 60) }, { name: 'Two.wav', buffer: beeps(126, 500, 60) }])
  await loadDecks(page, 'One', 'Two')
  await page.getByRole('tab', { name: 'Pads' }).tap()
  return errors
}

test('two hands: both faders and an EQ knob move at the same time', async ({ page, context }) => {
  await ready(page)
  const f = fingers(await context.newCDPSession(page))
  const a = await mid(page, 'slider', 'Volume, channel 1'), b = await mid(page, 'slider', 'Volume, channel 2'), k = await mid(page, 'slider', 'Low EQ, channel 1')
  const before = await state<any>(page, 's.mixer')
  await f.down(1, ...a); await f.down(2, ...b); await f.down(3, ...k)
  for (let i = 1; i <= 10; i++) await f.move([1, a[0], a[1] + i * 3], [2, b[0], b[1] + i * 6], [3, k[0] - i * 5, k[1]])
  const during = await state<any>(page, 's.mixer')
  await f.up(1); await f.up(2); await f.up(3)
  expect(before.fader[0] - during.fader[0]).toBeGreaterThan(0.05)
  expect(before.fader[1] - during.fader[1]).toBeGreaterThan((before.fader[0] - during.fader[0]) * 1.5)
  expect(during.eq[0][0]).toBeLessThan(-0.1)
  expect(await page.evaluate(() => [scrollX, scrollY, visualViewport!.scale])).toEqual([0, 0, 1]) // the page itself never moves
})

test('pads: several at once, and a held roll releases in time', async ({ page, context }) => {
  await ready(page)
  await page.getByRole('button', { name: 'Play, deck 1' }).tap()
  await page.getByRole('button', { name: 'Play, deck 2' }).tap()
  await expect.poll(async () => (await status(page, 1)).playing).toBe(true)
  const f = fingers(await context.newCDPSession(page))
  const p1 = await mid(page, 'button', /^Pad 1, deck 1/), p2 = await mid(page, 'button', /^Pad 2, deck 1/), q = await mid(page, 'button', /^Pad 1, deck 2/)
  await f.down(1, ...p1); await f.down(2, ...p2); await f.down(3, ...q)
  await f.up(1); await f.up(2); await f.up(3)
  await expect.poll(() => state(page, 's.decks[0].track.hotCues.filter(Boolean).length + s.decks[1].track.hotCues.filter(Boolean).length')).toBe(3)
  await page.getByRole('radio', { name: 'Roll' }).first().tap()
  const r = await mid(page, 'button', /^Pad 5, deck 1/)
  await f.down(1, ...r)
  await page.waitForTimeout(500)
  expect(Number.isFinite((await status(page, 0)).slipPos)).toBe(true)
  await f.up(1)
  await page.waitForTimeout(100)
  expect(Number.isFinite((await status(page, 0)).slipPos)).toBe(false)
})

test('both jog wheels scratch at once', async ({ page, context }) => {
  await ready(page)
  const f = fingers(await context.newCDPSession(page))
  await page.evaluate(() => { const e = (window as any).dj.engine; e.send({ t: 'seek', d: 0, pos: 20 }); e.send({ t: 'seek', d: 1, pos: 20 }) })
  const at = async (d: string) => { const b = (await page.getByLabel(`Jog wheel, deck ${d}`).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, r: b.width * 0.3 } }
  const A = await at('1'), B = await at('2')
  const p = (o: typeof A, a: number) => [o.x + o.r * Math.cos(a), o.y + o.r * Math.sin(a)] as const
  await f.down(1, ...p(A, 0)); await f.down(2, ...p(B, 0))
  for (let i = 1; i <= 20; i++) await f.move([1, ...p(A, i * 0.08)], [2, ...p(B, -i * 0.08)])
  await page.waitForTimeout(150)
  expect((await status(page, 0)).pos).toBeGreaterThan(20.3)
  expect((await status(page, 1)).pos).toBeLessThan(19.7)
  await f.up(1); await f.up(2)
})

test('pinch zooms the waveform, not the page', async ({ page, context }) => {
  await ready(page)
  const f = fingers(await context.newCDPSession(page))
  const w = (await page.getByLabel(/Waveform, deck 1/).boundingBox())!
  const y = w.y + w.height / 2, z = await state<number>(page, 's.zoom')
  await f.down(1, 500, y); await f.down(2, 600, y)
  for (let i = 1; i <= 10; i++) await f.move([1, 500 - i * 10, y], [2, 600 + i * 10, y])
  await f.up(1); await f.up(2)
  expect(await state<number>(page, 's.zoom')).toBeGreaterThan(z * 1.5)
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1)
})
