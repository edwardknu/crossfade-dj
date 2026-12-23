import { expect, test } from '@playwright/test'
import { fakeAudio } from './fake-audio'
import { addFiles, beeps, open } from './helpers'

test('without Web Audio the app says so instead of showing dead controls', async ({ page }) => {
  await page.addInitScript(() => { for (const k of ['AudioContext', 'webkitAudioContext', 'AudioWorkletNode']) delete (window as any)[k] })
  await page.goto('/?view=software')
  await expect(page.getByRole('heading', { name: 'No sound engine' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play, deck 1' })).toHaveCount(0)
})

test('library, analysis and storage work and survive a reload', async ({ page }) => {
  await fakeAudio(page)
  await open(page)
  const lib = page.getByRole('tab', { name: 'Library' })
  await lib.click()
  await addFiles(page, [{ name: 'Ana - Bravo.wav', buffer: beeps(124, 1000, 25) }])
  await expect(page.locator('.lib-list .c-bpm')).toHaveText('124.0')
  await page.getByRole('button', { name: 'Add to favorites' }).click()
  await page.waitForTimeout(300)
  await page.reload()
  await lib.click()
  await expect(page.locator('.lib-list .c-bpm')).toHaveText('124.0')
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible()
  // The audio itself is stored too, whether as a Blob or as bytes.
  expect(await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('crossfade-dj'); r.onsuccess = () => { const q = r.result.transaction('files').objectStore('files').getAll(); q.onsuccess = () => { const f = q.result[0]; ok(f.blob?.size ?? f.raw.byteLength) } } }))).toBeGreaterThan(1e6)
})
