import { expect, test } from '@playwright/test'
import { addFiles, badLayout, beeps, loadDecks, open, state, status } from './helpers'

test('board in one window, software in another, one session', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = await open(page)
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  const [soft] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open software in a new window' }).click()])
  soft.on('pageerror', (e) => errors.push('popup: ' + e.message))
  soft.on('console', (m) => m.type() === 'error' && errors.push('popup: ' + m.text()))
  await soft.setViewportSize({ width: 1440, height: 900 })
  await expect(soft.getByRole('tab', { name: 'Playlists' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'DJControl Inpulse 300 MK2' })).toBeVisible()
  // It has the real styles and font, not bare HTML.
  expect(await soft.evaluate(async () => { await document.fonts.ready; return [getComputedStyle(document.querySelector('.top')!).display, document.fonts.check('13px "Archivo Variable"')] })).toEqual(['flex', true])

  // Adding songs from the second window: the file picker has to belong to it.
  const pick = soft.waitForEvent('filechooser')
  await soft.getByRole('button', { name: 'Add music' }).first().click()
  await (await pick).setFiles([{ name: 'Alpha.wav', mimeType: 'audio/wav', buffer: beeps(120, 1000, 60) }, { name: 'Bravo.wav', mimeType: 'audio/wav', buffer: beeps(124, 500, 60) }])
  await expect.poll(() => state(page, "s.tracks.filter((t) => t.analysis === 'done').length"), { timeout: 30_000 }).toBe(2)
  await soft.getByRole('button', { name: 'Load Alpha on deck 1' }).click()
  await soft.getByRole('button', { name: 'Load Bravo on deck 2' }).click()
  await expect.poll(() => status(page, 1).then((s) => s.loaded)).toBe(true)

  // Board plays, software follows, and the other way round.
  await page.getByRole('button', { name: 'Play or pause, deck 1' }).click()
  await expect(soft.getByRole('button', { name: 'Pause, deck 1' })).toBeVisible()
  await soft.getByRole('slider', { name: 'Low EQ, channel 2' }).focus()
  await soft.keyboard.press('ArrowDown')
  await expect(page.getByRole('slider', { name: 'Low EQ, deck 2' })).toHaveAttribute('aria-valuenow', /-/)
  await soft.locator('.top h1').click()
  await soft.keyboard.press('o')
  await expect.poll(() => state(page, 's.decks[1].playing')).toBe(true)

  // The waveform in the second window moves.
  const shot = async () => (await soft.locator('.waves canvas').first().screenshot()).toString('base64')
  const a = await shot()
  await soft.waitForTimeout(300)
  expect(await shot()).not.toBe(a)
  await soft.screenshot({ path: 'shots/second-window.png' })

  // Dialogs open where they were asked for.
  await soft.getByRole('button', { name: 'Settings' }).click()
  await expect(soft.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await soft.getByRole('button', { name: 'Close' }).click()

  // Closing the second window leaves the music alone, and it can be opened again.
  await soft.close()
  await expect(page.getByRole('button', { name: 'Open software in a new window' })).toBeVisible()
  const p = (await status(page, 0)).pos
  await page.waitForTimeout(400)
  expect((await status(page, 0)).pos - p).toBeGreaterThan(0.3)
  const [again] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open software in a new window' }).click()])
  await expect(again.getByRole('button', { name: 'Pause, deck 1' })).toBeVisible()
  // Reloading the second window closes it instead of leaving it empty.
  await Promise.all([again.waitForEvent('close'), again.evaluate(() => location.reload()).catch(() => {})])
  expect(await state(page, 's.popup')).toBe(false)
  expect(errors).toEqual([])
})

test('the board fits common screens and is what opens first on a big one', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 700 })
  await page.goto('/?test')
  await expect(page.locator('.hw')).toBeVisible()
  for (const [width, height] of [[1366, 700], [1920, 1000], [1180, 820], [1024, 768], [2560, 1300]]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(120)
    const bad = await page.evaluate(() => {
      const out: string[] = []
      const hw = document.querySelector('.hw')!.getBoundingClientRect()
      if (hw.left < 0 || hw.top < 0 || hw.right > innerWidth || hw.bottom > innerHeight) out.push('board off screen')
      if (Math.abs(hw.width / hw.height - 1382 / 815) > 0.01) out.push('wrong shape')
      const els = [...document.querySelectorAll<HTMLElement>('.board button, .hw [role=slider], .hw canvas, .hw [role=spinbutton]')]
      const box = els.map((e) => e.getBoundingClientRect())
      els.forEach((e, i) => {
        const r = box[i], n = e.getAttribute('aria-label') ?? e.textContent
        if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) out.push('off screen: ' + n)
        if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2) out.push('text cut: ' + n)
        const mid = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (mid && !e.contains(mid)) out.push(`covered: ${n} by ${mid.className}`)
      })
      return out
    })
    expect.soft(bad, `${width}x${height}`).toEqual([])
    await page.screenshot({ path: `shots/board-${width}x${height}.png` })
  }
})

test('full screen on the board: more room, the music goes on, and it can be left both ways', async ({ page }) => {
  await open(page)
  await addFiles(page, [{ name: 'One.wav', buffer: beeps(120, 1000, 30) }])
  await loadDecks(page, 'One')
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await page.evaluate(() => (window as any).dj.engine.send({ t: 'play', d: 0 }))
  const isFull = () => page.evaluate(() => !!document.fullscreenElement)
  const width = () => page.locator('.hw').evaluate((e) => e.getBoundingClientRect().width)
  const before = await width()
  await page.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(isFull).toBe(true)
  await expect(page.getByRole('button', { name: 'Show software here' })).toHaveCount(0)
  await expect.poll(width).toBeGreaterThan(before)
  expect(await badLayout(page, false)).toEqual([])
  await expect.poll(() => status(page, 0).then((s) => s.playing && s.pos > 0.2)).toBe(true)
  await page.getByRole('button', { name: 'Exit full screen' }).click()
  await expect.poll(isFull).toBe(false)
  await expect.poll(width).toBe(before)
  // Leaving with Escape goes around our button; the board has to notice.
  await page.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(isFull).toBe(true)
  await page.evaluate(() => document.exitFullscreen())
  await expect(page.getByRole('button', { name: 'Show software here' })).toBeVisible()
  expect((await status(page, 0)).playing).toBe(true)
})
