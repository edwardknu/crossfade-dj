import { expect, test } from '@playwright/test'
import { addFiles, beeps, loadDecks, open, state, status } from './helpers'

test('shortcuts drive the app, stay quiet while typing, and can be changed', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(120, 1000, 60) }])
  await loadDecks(page, 'One')
  await page.keyboard.press('Space')
  await expect.poll(() => status(page, 0).then((s) => s.playing)).toBe(true)
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(250)
  expect((await status(page, 0)).rate).toBeGreaterThan(1.02)
  await page.keyboard.up('ArrowRight')
  await page.waitForTimeout(300)
  expect((await status(page, 0)).rate).toBeCloseTo(1, 2)
  await page.keyboard.press('3')
  expect(await state(page, '!!s.decks[0].track.hotCues[2]')).toBe(true)
  await page.keyboard.press('Shift+3')
  expect(await state(page, '!!s.decks[0].track.hotCues[2]')).toBe(false)
  await page.keyboard.press('F1')
  expect(await state(page, 's.fx.echo.on')).toBe(true)
  await page.keyboard.press('F9')
  expect(await state(page, 's.fx.echo.on')).toBe(false)
  await page.keyboard.press('z')
  expect(await state<number>(page, 's.mixer.xf')).toBeLessThan(0)
  await page.keyboard.press('Shift+ArrowUp')
  expect(await state<number>(page, 's.decks[0].tempo')).toBeCloseTo(1.001, 4)
  await page.keyboard.press('e')
  await expect.poll(() => status(page, 0).then((s) => s.loopOn)).toBe(true)
  await page.keyboard.press('Tab')
  expect(await state(page, 's.focus')).toBe(1)
  await page.keyboard.press('Tab')

  await page.keyboard.press('/')
  await expect(page.locator('#search')).toBeFocused()
  await page.keyboard.type('q 1 z w')
  expect(await page.locator('#search').inputValue()).toBe('q 1 z w')
  expect((await status(page, 0)).playing).toBe(true)
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('radio', { name: 'Keyboard' }).click()
  const row = page.locator('.keys > div', { hasText: 'Crossfader to centre' })
  await row.getByRole('button').click()
  await page.keyboard.press('g')
  await expect(row.getByRole('button')).toHaveText('G')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.keyboard.press('g')
  expect(await state(page, 's.mixer.xf')).toBe(0)
})

test('every button does something', async ({ page }) => {
  // Presses each control in turn and requires a change in state, engine commands, or the page.
  const errors = await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(120, 1000, 60) }, { name: 'Two.wav', buffer: beeps(126, 1000, 60) }])
  await loadDecks(page, 'One', 'Two')
  const dead = await page.evaluate(async () => {
    const dj = (window as any).dj
    let n = 0
    const send = dj.engine.send.bind(dj.engine)
    dj.engine.send = (...a: any[]) => (n++, send(...a))
    for (const o of [dj.engine.sampler, dj.engine.preview]) for (const k of ['stopAll', 'play']) if (o[k]) { const f = o[k].bind(o); o[k] = (...a: any[]) => (n++, f(...a)) }
    const click = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () { n++; if (this.type !== 'file') click.call(this) }
    const full = Element.prototype.requestFullscreen
    Element.prototype.requestFullscreen = async function () { n++ }
    HTMLAnchorElement.prototype.click = function () { n++ }
    ;(window as any).showOpenFilePicker = (window as any).showDirectoryPicker = undefined
    dj.engine.send({ t: 'play', d: 0 }); dj.engine.send({ t: 'play', d: 1 })
    dj.set((s: any) => ({ settings: { ...s.settings, protectDeck: false }, decks: s.decks.map((d: any) => ({ ...d, playing: true })) }))
    await new Promise((r) => setTimeout(r, 300))
    const bad: string[] = []
    const seen = new Set<string>()
    const name = (b: Element) => (b.getAttribute('aria-label') || b.textContent || '').trim()
    const pass = async (root: string) => {
      for (const label of [...document.querySelectorAll(root + ' button:not(:disabled)')].map(name)) {
        if (seen.has(label) || /Eject|Load |Stop, deck|Full screen/.test(label)) continue
        seen.add(label)
        const b = [...document.querySelectorAll<HTMLButtonElement>(root + ' button:not(:disabled)')].find((x) => name(x) === label)
        if (!b) continue
        const before = dj.get(), k = n
        b.click()
        await new Promise((r) => setTimeout(r, 25))
        // Sampling renders sound first, which takes longer on a busy computer.
        for (let i = 0; i < 20 && dj.get() === before && n === k; i++) await new Promise((r) => setTimeout(r, 25))
        if (dj.get() === before && n === k && !b.matches('.on, [aria-selected=true], [aria-checked=true], [aria-pressed]')) bad.push(label)
        if (dj.get().dialog) dj.set({ dialog: null })
        await new Promise((r) => setTimeout(r, 5))
      }
    }
    await pass('.decks')
    for (const t of ['Effects', 'Sampler', 'Favorites', 'Playlists']) {
      ;[...document.querySelectorAll<HTMLElement>('[role=tab]')].find((x) => x.textContent!.startsWith(t))!.click()
      await new Promise((r) => setTimeout(r, 50))
      await pass('.dock')
    }
    await pass('.top')
    void full
    return { bad, tested: seen.size }
  })
  console.log(dead)
  expect(dead.tested).toBeGreaterThan(60)
  expect(dead.bad).toEqual([])
  expect(errors).toEqual([])
})
