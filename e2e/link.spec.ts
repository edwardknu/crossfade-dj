import { devices, expect, test, type Browser, type Page } from '@playwright/test'
import { addFiles, badLayout, beeps, fingers, loadDecks, open, spectrum, state, status, tones } from './helpers'

const SIZES = { iphone: [390, 664], small: [375, 548], sideways: [750, 342], ipad: [1180, 746], ipadUp: [820, 1106] } as const
async function device(browser: Browser, url: string, size: keyof typeof SIZES) {
  const [width, height] = SIZES[size]
  const ctx = await browser.newContext({
    viewport: { width, height }, screen: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
    userAgent: (size.startsWith('ipad') ? devices['iPad Pro 11'] : devices['iPhone 14']).userAgent,
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  return { page, ctx, errors, touch: fingers(await ctx.newCDPSession(page)) }
}
const connected = (p: Page) => expect(p.locator('.rmsg')).toHaveCount(0)
async function start(page: Page, songs = true) {
  await open(page)
  if (songs) {
    await addFiles(page, [{ name: 'One.wav', buffer: tones(60) }, { name: 'Two.wav', buffer: beeps(126, 500, 60) }])
    await loadDecks(page, 'One', 'Two')
  }
  return link(page)
}
async function link(page: Page) {
  await page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await expect.poll(() => state(page, 's.link.state')).toBe('on')
  const url = await state<string>(page, 's.link.urls[0]')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  return url.replace('/#', '/?test#')
}
const mid = async (p: Page, name: string | RegExp, role: 'slider' | 'button' = 'slider') => {
  const b = (await p.getByRole(role, { name, exact: true }).first().boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2] as const
}
const tab = (p: Page, name: string) => p.getByRole('tab', { name }).tap()

test('every screen fits on phones and iPads, both ways up', async ({ page, browser }) => {
  const url = await start(page)
  await Promise.all((Object.keys(SIZES) as (keyof typeof SIZES)[]).map(async (size) => {
    const d = await device(browser, url, size)
    await connected(d.page)
    for (const v of ['Deck 1', 'Mixer', 'Deck 2']) {
      await tab(d.page, v)
      await d.page.waitForTimeout(200)
      expect.soft((await badLayout(d.page, false)), `${size} ${v}`).toEqual([])
      // Fingers need room.
      const tiny = await d.page.evaluate(() => [...document.querySelectorAll('.rk, .rdial, .rnav button, .fader')].map((e) => [e.getAttribute('aria-label') ?? e.textContent, e.getBoundingClientRect()] as const).filter(([, r]) => r.width < 34 || r.height < 29).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`))
      expect.soft(tiny, `${size} ${v} too small`).toEqual([])
      const cut = await d.page.evaluate(() => [...document.querySelectorAll('.rdial b, .rdial output, .rk')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
      expect.soft(cut, `${size} ${v} cut off`).toEqual([])
    }
    expect(await d.page.getByRole('tab', { name: 'Board' }).count()).toBe(size.startsWith('ipad') ? 1 : 0)
    expect(d.errors).toEqual([])
    await d.ctx.close()
  }))
})

test('dials: swiping right turns up, left turns down, on the phone and on the drawn board', async ({ page, browser }) => {
  const url = await start(page)
  const [phone, ipad] = await Promise.all([device(browser, url, 'iphone'), device(browser, url, 'ipad')])
  await tab(phone.page, 'Mixer')
  await connected(phone.page); await connected(ipad.page)
  const eq = () => state<number>(page, 's.mixer.eq[0][0]')
  for (const { page: p, touch } of [phone, ipad]) {
    const at = await mid(p, 'Low EQ, deck 1')
    await touch.down(1, ...at)
    for (let i = 1; i <= 8; i++) await touch.move([1, at[0] + i * 6, at[1]])
    await expect.poll(eq).toBeGreaterThan(0.3)
    await touch.up(1)
    const high = await eq()
    await p.waitForTimeout(320)
    await touch.down(1, ...at)
    for (let i = 1; i <= 8; i++) await touch.move([1, at[0] - i * 12, at[1]])
    await expect.poll(eq).toBeLessThan(high - 0.6)
    await p.waitForTimeout(120) // the last movement is still on its way
    // Up and down does nothing, so a crooked swipe can't confuse it.
    const v = await eq()
    for (let i = 1; i <= 8; i++) await touch.move([1, at[0] - 96, at[1] + i * 9])
    await p.waitForTimeout(120)
    expect(await eq()).toBe(v)
    await touch.up(1)
    // The dial on the device agrees with the computer.
    expect(await state(p, 's.mixer.eq[0][0]')).toBeCloseTo(v, 5)
    await p.waitForTimeout(320)
    await touch.down(1, ...at); await touch.up(1); await touch.down(1, ...at); await touch.up(1)
    await expect.poll(eq).toBe(0)
    await p.waitForTimeout(320)
  }
  // The board's BROWSER knob: right is the next song, left the one before.
  await page.evaluate(() => { const s = (window as any).dj; s.set({ selected: [s.get().tracks[0].id], sort: 'title', sortDir: 1 }) })
  const pick = () => state<string>(page, 's.tracks.find((t) => t.id === s.selected[0]).title')
  await expect.poll(() => ipad.page.locator('.bl-pick').textContent()).toContain(await pick())
  const b = await mid(ipad.page, 'Browser', 'spinbutton' as never)
  for (const [dx, want] of [[60, 'Two'], [-60, 'One']] as const) {
    await ipad.touch.down(1, ...b); await ipad.touch.move([1, b[0] + dx / 2, b[1]]); await ipad.touch.move([1, b[0] + dx, b[1]]); await ipad.touch.up(1)
    await expect.poll(pick).toBe(want)
  }
})

test('quick nudges, and a touch right after the page opens, never reset a dial', async ({ page, browser }) => {
  const url = await start(page, false)
  const { page: p, touch } = await device(browser, url, 'iphone')
  await connected(p)
  await tab(p, 'Mixer')
  const at = await mid(p, 'High EQ, deck 2')
  const eq = () => state<number>(p, 's.mixer.eq[1][2]')
  // As if the page had only just opened: its clock starts near zero.
  await p.evaluate(() => { const t0 = performance.now(), real = performance.now.bind(performance); performance.now = () => real() - t0 })
  await touch.down(1, ...at); await touch.move([1, at[0] + 20, at[1]]); await touch.up(1)
  await expect.poll(eq).toBeGreaterThan(0.15)
  // Two nudges in small steps, inside the time of a double tap.
  let last = await eq()
  for (let k = 0; k < 2; k++) {
    await p.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y)!.closest('[role=slider]')!
      const go = (t: string, dx: number) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 7, pointerType: 'touch', button: 0, clientX: x + dx, clientY: y }))
      go('pointerdown', 0)
      for (let i = 1; i <= 5; i++) go('pointermove', i * 2)
      go('pointerup', 10)
    }, at as unknown as number[])
    const now = await eq()
    expect(now).toBeGreaterThan(last)
    last = now
  }
})

test('fast movements on a device redraw the computer at most once a frame, and reach the sound at once', async ({ page, browser }) => {
  const url = await start(page, false)
  const { page: p } = await device(browser, url, 'iphone')
  await connected(p)
  await tab(p, 'Mixer')
  const low = page.getByRole('slider', { name: /^Low/ }).first() // deck 1's
  await low.evaluate((el) => {
    const w = window as any
    w.__draws = 0; w.__sets = 0
    new MutationObserver(() => w.__draws++).observe(el, { attributes: true, attributeFilter: ['aria-valuenow'] })
    let was = w.dj.get().mixer
    w.__poll = setInterval(() => { const m = w.dj.get().mixer; if (m !== was) { was = m; w.__sets++ } }, 1)
  })
  const n = await p.evaluate(async () => {
    const { dj } = window as any
    const el = document.querySelector('[aria-label="Low EQ, deck 1"]')!, r = el.getBoundingClientRect()
    const go = (t: string, x: number) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 5, pointerType: 'touch', button: 0, clientX: r.x + 30 + x, clientY: r.y + 20 }))
    go('pointerdown', 0)
    const t0 = performance.now()
    let i = 0
    while (performance.now() - t0 < 1000) { go('pointermove', 30 * Math.sin(++i / 15)); await new Promise((ok) => setTimeout(ok, 4)) }
    go('pointermove', 40); go('pointerup', 40)
    return dj.get().mixer.eq[0][0] as number
  })
  await expect.poll(() => state(page, 's.mixer.eq[0][0]')).toBeCloseTo(n, 5)
  await expect.poll(() => low.getAttribute('aria-valuenow').then(Number)).toBeCloseTo(n, 2)
  const { draws, sets } = await page.evaluate(() => { const w = window as any; clearInterval(w.__poll); return { draws: w.__draws, sets: w.__sets } })
  console.log({ draws, sets })
  expect(draws).toBeGreaterThan(20)
  expect(draws).toBeLessThan(72)
})

test('several things at once: three fingers on the iPad while the phone plays a deck, and you hear it', async ({ page, browser }) => {
  const url = await start(page)
  const [phone, ipad] = await Promise.all([device(browser, url, 'iphone'), device(browser, url, 'ipad')])
  await connected(phone.page); await connected(ipad.page)
  await phone.page.getByRole('button', { name: 'Play, deck 1' }).tap()
  await expect.poll(() => status(page, 0).then((s) => s.playing)).toBe(true)
  const before = await spectrum(page, [60, 1000])
  const [xf, low, vol] = [await mid(ipad.page, 'Crossfader'), await mid(ipad.page, 'Low EQ, deck 1'), await mid(ipad.page, 'Volume, deck 2')]
  const t = ipad.touch
  await t.down(1, ...xf); await t.down(2, ...low); await t.down(3, ...vol)
  for (let i = 1; i <= 15; i++) await t.move([1, xf[0] - i, xf[1]], [2, low[0] - i * 7, low[1]], [3, vol[0], vol[1] + i * 3])
  const pad = await mid(phone.page, /^Pad 1, deck 1/, 'button')
  await phone.touch.down(1, ...pad) // the phone sets a hot cue while three fingers are down on the iPad
  await expect.poll(() => state(page, '!!s.decks[0].track.hotCues[0]')).toBe(true)
  await phone.touch.up(1)
  const m = await state<any>(page, 's.mixer')
  expect(m.xf).toBeLessThan(-0.2)
  expect(m.eq[0][0]).toBeLessThan(-0.9)
  expect(m.fader[1]).toBeLessThan(0.7)
  await t.up(1); await t.up(2); await t.up(3)
  const after = await spectrum(page, [60, 1000])
  expect(before[0] - after[0]).toBeGreaterThan(20)
  expect(Math.abs(before[1] - after[1])).toBeLessThan(3)
  // Both devices show the same as the computer.
  for (const d of [phone, ipad]) await expect.poll(() => state<any>(d.page, 's.mixer')).toEqual(await state(page, 's.mixer'))
  await expect.poll(() => state(phone.page, '!!s.decks[0].wave && s.decks[0].wave.detail.length > 1000')).toBe(true)
  // The playhead on the phone runs with the computer's.
  const gap = await Promise.all([page, phone.page].map((p) => p.evaluate(() => [(window as any).dj.engine.position(0), Date.now() / 1000])))
  expect(Math.abs(gap[0][0] - gap[1][0] - (gap[0][1] - gap[1][1]))).toBeLessThan(0.04)
})

test('jog wheel: turning it on the iPad moves the song by the same amount', async ({ page, browser }) => {
  const url = await start(page)
  const { page: p, touch } = await device(browser, url, 'ipad')
  await connected(p)
  await page.evaluate(() => (window as any).dj.engine.send({ t: 'seek', d: 0, pos: 20 }))
  const b = (await p.getByLabel('Jog wheel, deck 1').boundingBox())!
  const at = (a: number) => [b.x + b.width / 2 + b.width * 0.3 * Math.cos(a), b.y + b.height / 2 + b.width * 0.3 * Math.sin(a)] as const
  await touch.down(1, ...at(0))
  for (let i = 1; i <= 40; i++) await touch.move([1, ...at((i / 40) * Math.PI)])
  await expect.poll(() => status(page, 0).then((s) => s.pos)).toBeCloseTo(20.9, 1) // half a turn of a 1.8 second record
  await touch.up(1)
  await expect.poll(() => status(page, 0).then((s) => s.scratching)).toBe(false)
})

test('losing a device lets go of whatever it held', async ({ page, browser }) => {
  const url = await start(page)
  const d = await device(browser, url, 'iphone')
  await connected(d.page)
  await d.page.getByRole('button', { name: 'Play, deck 1' }).tap()
  await d.page.getByRole('button', { name: 'LOOP pads, deck 1' }).tap()
  await expect(d.page.getByRole('button', { name: /^Pad 5, deck 1: 1 beat/ })).toBeEnabled()
  await d.touch.down(1, ...(await mid(d.page, /^Pad 5, deck 1/, 'button')))
  await expect.poll(async () => Number.isFinite((await status(page, 0)).slipPos)).toBe(true)
  await d.ctx.close()
  await expect.poll(async () => Number.isFinite((await status(page, 0)).slipPos)).toBe(false)
  expect((await status(page, 0)).playing).toBe(true) // the music goes on
  expect(await state(page, 's.link.devices.length')).toBe(0)
  // The same for a cue button held down.
  const e = await device(browser, url, 'iphone')
  await connected(e.page)
  await tab(e.page, 'Deck 2')
  await e.touch.down(1, ...(await mid(e.page, 'Cue, deck 2', 'button')))
  await expect.poll(() => status(page, 1).then((s) => s.playing)).toBe(true)
  await e.ctx.close()
  await expect.poll(() => status(page, 1).then((s) => s.playing)).toBe(false)
})

test('codes, reconnecting and turning off', async ({ page, browser }) => {
  const url = await start(page, false)
  const wrong = await device(browser, url.replace(/#.*/, '#AAAA2222'), 'iphone')
  await expect(wrong.page.getByText('This link is not valid any more')).toBeVisible()
  const d = await device(browser, url, 'iphone')
  await connected(d.page)
  // Reloading the computer's page: the phone waits, then carries on.
  await page.reload()
  await expect.poll(() => state(page, 's.link.devices.length'), { timeout: 10_000 }).toBe(1)
  await connected(d.page)
  await tab(d.page, 'Mixer')
  await d.page.getByRole('button', { name: 'Headphones, deck 2' }).tap()
  await expect.poll(() => state(page, 's.mixer.cue[1]')).toBe(true)
  // A new code shuts the old one out.
  await page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await page.getByRole('button', { name: 'Make a new code' }).click()
  await expect(d.page.getByText('Lost the computer')).toBeVisible()
  await expect.poll(() => state(page, 's.link.state')).toBe('on')
  expect(await state<string>(page, 's.link.urls[0]')).not.toContain(url.slice(-8))
  await page.getByRole('button', { name: 'Turn off' }).click()
  expect(await state(page, 's.link.state')).toBe('off')
})

test('every phone control does something on the computer', async ({ page, browser }) => {
  test.slow()
  const url = await start(page)
  const { page: p, errors } = await device(browser, url, 'iphone')
  await connected(p)
  await page.evaluate(() => { const e = (window as any).dj.engine; (window as any).__sent = 0; const f = e.send.bind(e); e.send = (...a: any[]) => { (window as any).__sent++; return f(...a) } })
  const snap = () => page.evaluate(() => { const s = (window as any).dj.get(); return JSON.stringify([s.mixer, s.racks, s.decks.map((k: any) => ({ ...k, wave: 0 })), s.guide, s.view, s.browse, s.selected, s.samples, s.samplesPlaying, s.toasts.map((t: any) => t.id), (window as any).__sent]) })
  // Start on the second song, so "previous" has somewhere to go.
  await page.evaluate(() => { const s = (window as any).dj; s.set({ sort: 'title', sortDir: 1, selected: [s.get().tracks.find((t: any) => t.title === 'Two').id] }) })
  const dead: string[] = []
  let count = 0
  const each = async (sel: string, act: (l: ReturnType<Page['locator']>) => Promise<unknown>) => {
    const n = await p.locator(sel).count()
    for (let i = 0; i < n; i++) {
      const l = p.locator(sel).nth(i)
      if (await l.isDisabled()) continue
      const before = await snap()
      await act(l)
      count++
      await expect.poll(snap, { timeout: 1200, intervals: [20, 40, 80] }).not.toBe(before).catch(async () => dead.push((await l.getAttribute('aria-label'))!))
    }
  }
  for (const v of ['Deck 1', 'Mixer', 'Deck 2']) {
    await tab(p, v)
    await each('.rview .rk:not([aria-label^="Shift"]), .rm-pick', (l) => l.tap())
    await each('.rview [role=slider]', async (l) => { await l.focus(); await p.keyboard.press('ArrowLeft') })
  }
  console.log({ dead, count })
  // OUT only works after IN, and pads in other modes are covered by the board's tests.
  expect(dead).toEqual([])
  expect(count).toBeGreaterThan(70)
  // SHIFT gives the board's second functions: here, deleting a hot cue.
  await tab(p, 'Deck 1')
  await p.getByRole('button', { name: 'HOT CUE pads, deck 1' }).tap()
  if (!(await state(page, '!!s.decks[0].track.hotCues[2]'))) await p.getByRole('button', { name: /^Pad 3, deck 1/ }).tap()
  await expect.poll(() => state(page, '!!s.decks[0].track.hotCues[2]')).toBe(true)
  await p.getByRole('button', { name: 'Shift, deck 1' }).tap()
  await p.getByRole('button', { name: /^Pad 3, deck 1/ }).tap()
  await expect.poll(() => state(page, '!!s.decks[0].track.hotCues[2]')).toBe(false)
  expect(errors).toEqual([])
})

test('how long a touch takes to arrive', async ({ page, browser }) => {
  const url = await start(page)
  const { page: p } = await device(browser, url, 'iphone')
  await connected(p)
  await page.evaluate(() => { const w = window as any; w.__at = []; const e = w.dj.engine, f = e.send.bind(e); e.send = (c: any) => { if (c.t === 'play' || c.t === 'pause') w.__at.push(Date.now()); return f(c) } })
  const went: number[] = []
  for (let i = 0; i < 20; i++) {
    went.push(await p.evaluate(() => { const b = document.querySelector('[aria-label$="lay, deck 1"], [aria-label="Pause, deck 1"]')!; const t = Date.now(); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9 })); b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 9 })); return t }))
    await p.waitForTimeout(60)
  }
  const at = await page.evaluate(() => (window as any).__at as number[])
  expect(at.length).toBe(20)
  const ms = at.map((t, i) => t - went[i]).sort((a, b) => a - b)
  console.log(`touch to computer: median ${ms[10]} ms, slowest ${ms[19]} ms (no Wi-Fi in between)`)
  expect(ms[10]).toBeLessThan(25)
})

test('full screen on an iPad keeps the link and the tabs; where it is not allowed there is no button', async ({ page, browser }) => {
  const url = await start(page, false)
  const { page: p } = await device(browser, url, 'ipad')
  await connected(p)
  await p.getByRole('button', { name: 'Full screen', exact: true }).tap()
  await expect.poll(() => p.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await tab(p, 'Mixer')
  await p.getByRole('button', { name: 'Headphones, deck 1' }).tap()
  await expect.poll(() => state(page, 's.mixer.cue[0]')).toBe(true)
  await p.getByRole('button', { name: 'Exit full screen' }).tap()
  await expect.poll(() => p.evaluate(() => !!document.fullscreenElement)).toBe(false)
  // As on an iPhone.
  await p.addInitScript(() => { for (const k of ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen']) delete (Element.prototype as any)[k] })
  await p.reload()
  await connected(p)
  await expect(p.getByRole('button', { name: /full screen/i })).toHaveCount(0)
})
