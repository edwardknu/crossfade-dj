import { expect, test } from '@playwright/test'
import { addFiles, open, wav } from './helpers'

test('loading tracks over and over does not pile up memory', async ({ page, context }) => {
  const errors = await open(page)
  const f = (hz: number) => wav(120, (t) => 0.3 * Math.sin(2 * Math.PI * hz * t))
  await addFiles(page, [{ name: 'One.wav', buffer: f(200) }, { name: 'Two.wav', buffer: f(300) }])
  const cdp = await context.newCDPSession(page)
  const load = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await page.getByRole('button', { name: `Load ${i % 2 ? 'One' : 'Two'} on deck 1` }).click()
      const want = i % 2 ? 'One' : 'Two'
      await expect.poll(() => page.evaluate((t) => { const dj = (window as any).dj; return dj.get().decks[0].track?.title === t && dj.engine.status[0].loaded && Math.abs(dj.engine.status[0].pos) < 1 }, want)).toBe(true)
    }
    await page.waitForTimeout(500)
    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(300)
    const { usedSize, backingStorageSize = 0, embedderHeapUsedSize = 0 } = (await cdp.send('Runtime.getHeapUsage')) as any
    return (usedSize + backingStorageSize + embedderHeapUsedSize) / 1e6
  }
  const a = await load(4)
  const b = await load(14)
  console.log(`heap after 4 loads ${a.toFixed(1)} MB, after 18 loads ${b.toFixed(1)} MB`)
  expect(b - a).toBeLessThan(12) // one decoded track is 21 MB
  expect(errors).toEqual([])
})
