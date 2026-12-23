import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { addFiles, beeps, loadDecks, open, state, status } from './helpers'

const files = [
  { name: 'Zed - Alpha.wav', buffer: beeps(100, 1000, 15) },
  { name: 'Ana - Bravo.wav', buffer: beeps(124, 1000, 18) },
  { name: 'Moe - Charlie.wav', buffer: beeps(140, 1000, 21) },
]
const titles = (page: any) => page.locator('.lib-list .c-title').allTextContents()

test('import, metadata, search, sort, favorites, playlists, tags, delete', async ({ page }) => {
  await open(page)
  await addFiles(page, files)
  expect((await titles(page)).sort()).toEqual(['Alpha', 'Bravo', 'Charlie'])
  await page.getByRole('button', { name: 'Sort by BPM' }).click()
  expect(await titles(page)).toEqual(['Alpha', 'Bravo', 'Charlie'])
  await page.getByRole('button', { name: 'Sort by Artist' }).click()
  expect(await titles(page)).toEqual(['Bravo', 'Charlie', 'Alpha'])
  await page.locator('#search').fill('120-130')
  expect(await titles(page)).toEqual(['Bravo'])
  await page.locator('#search').fill('moe')
  expect(await titles(page)).toEqual(['Charlie'])
  await page.locator('#search').fill('')

  await page.getByRole('option', { name: /Alpha/ }).getByRole('button', { name: 'Add to favorites' }).click()
  await page.getByRole('tab', { name: 'Favorites' }).click()
  expect(await titles(page)).toEqual(['Alpha'])
  await page.getByRole('tab', { name: 'Playlists' }).click()

  await page.getByText('Bravo').click()
  await page.getByText('Charlie').click({ modifiers: ['Control'] })
  await page.getByLabel('Add to playlist').selectOption('+')
  await page.getByRole('textbox', { name: 'Name' }).fill('Warm up')
  await page.getByRole('button', { name: 'Create playlist' }).click()
  await page.getByRole('button', { name: /^Warm up/ }).click()
  expect(await titles(page)).toEqual(['Bravo', 'Charlie'])
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Peak time')
  await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click()
  await page.getByText('Charlie').click()
  await page.getByRole('button', { name: 'Move up' }).click()
  expect(await titles(page)).toEqual(['Charlie', 'Bravo'])
  await page.getByRole('button', { name: 'Edit info' }).click()
  await page.getByLabel('Tags').fill('vocal, late')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('button', { name: /^vocal/ }).click()
  expect(await titles(page)).toEqual(['Charlie'])

  await page.waitForTimeout(200)
  await page.reload()
  await expect(page.getByRole('button', { name: /^Peak time/ })).toBeVisible()
  await page.getByText('Alpha').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => titles(page)).toHaveLength(2)
})

test('backup restores preparation on a fresh browser and reconnects files', async ({ page, browser }) => {
  await open(page)
  await addFiles(page, files)
  await page.evaluate(() => {
    const dj = (window as any).dj
    const t = dj.get().tracks.find((x: any) => x.title === 'Bravo')
    dj.set({ selected: [t.id] })
  })
  await page.getByRole('button', { name: 'Load Bravo on deck 1' }).click()
  await expect.poll(() => status(page, 0).then((s) => s.loaded)).toBe(true)
  await page.getByRole('button', { name: /^Pad 3, deck 1/ }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('radio', { name: 'Library and backup' }).click()
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export backup' }).click()
  const json = readFileSync(await (await dl).path())

  const ctx = await browser.newContext({ baseURL: 'http://localhost:4178' })
  const p2 = await ctx.newPage()
  await open(p2)
  await p2.getByRole('button', { name: 'Settings' }).click()
  await p2.getByRole('radio', { name: 'Library and backup' }).click()
  const fc = p2.waitForEvent('filechooser')
  await p2.getByRole('button', { name: 'Restore backup' }).click()
  await (await fc).setFiles({ name: 'b.json', mimeType: 'application/json', buffer: json })
  await p2.getByRole('button', { name: 'Close' }).click()
  await p2.getByRole('button', { name: /^Missing files/ }).click()
  expect(await p2.locator('.lib-list .lib-row').count()).toBe(3)
  await p2.getByRole('button', { name: 'Load Bravo on deck 1' }).click()
  await expect(p2.locator('.toasts')).toContainText("can't be found")
  const re = p2.waitForEvent('filechooser')
  await p2.getByRole('button', { name: 'Reconnect files' }).click()
  await (await re).setFiles(files.map((f) => ({ ...f, mimeType: 'audio/wav' })))
  await expect.poll(() => state<number>(p2, "s.tracks.filter(t => t.source === 'missing').length")).toBe(0)
  await p2.getByRole('button', { name: /^All songs/ }).click()
  await loadDecks(p2, 'Bravo')
  expect((await state<any>(p2, 's.decks[0].track.hotCues[2]')).color).toBeTruthy()
  await ctx.close()
})

test('a library of 5,000 tracks stays quick', async ({ page }) => {
  await open(page)
  const ms = await page.evaluate(async () => {
    const dj = (window as any).dj
    const base = { album: '', duration: 200, key: 3, format: 'MP3', fileName: 'x', path: '', size: 1, addedAt: 1, lastPlayed: 0, plays: 0, favorite: false, tags: [], source: 'missing', analysis: 'done', grid: null, gridConfidence: 0, loudness: null, cue: 0, hotCues: [], loop: null, hasArt: false }
    dj.set({ tracks: Array.from({ length: 5000 }, (_, i) => ({ ...base, id: 't' + i, title: 'Song ' + i, artist: 'Artist ' + (i % 300), bpm: 90 + (i % 80) })) })
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const t = performance.now()
    for (const q of ['s', 'so', 'song 4', 'artist 12']) {
      dj.set({ search: q })
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
    }
    return { ms: (performance.now() - t) / 4, rows: document.querySelectorAll('.lib-list .lib-row').length }
  })
  console.log(ms)
  expect(ms.rows).toBeLessThan(60)
  expect(ms.ms).toBeLessThan(120)
})

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('/?view=software')
  await page.evaluate(async () => { await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 50)) })
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Use practice tracks' })).toBeVisible()
  await page.getByRole('button', { name: 'Use practice tracks' }).click()
  await expect(page.locator('.lib-list .lib-row')).toHaveCount(3, { timeout: 25_000 })
  await context.setOffline(false)
})
