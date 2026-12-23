import { devices, expect, test, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test'
import { fingers, state, status } from './helpers'

/** The website: no Crossfade server helps, so the two browsers find each other through relays and then talk directly. */
const SITE = 'http://site.localhost:4178/'
interface Relay { up: boolean; passed: string[]; subs: Map<WebSocketRoute, { id: string; topic: string }> }
/** Stands in for the public relays, so the test needs no internet and can look at what they get to see. */
const relays = (): Relay => ({ up: true, passed: [], subs: new Map() })
const serve = (c: BrowserContext, r: Relay) =>
  c.routeWebSocket(/^wss:/, (ws) => {
    if (!r.up) return void ws.close()
    ws.onMessage((m) => {
      const [kind, a, b] = JSON.parse(String(m))
      if (kind === 'REQ') r.subs.set(ws, { id: a, topic: b['#x'][0] })
      if (kind !== 'EVENT') return
      r.passed.push(String(m))
      for (const [to, s] of r.subs) if (s.topic === a.tags[0][1]) try { to.send(JSON.stringify(['EVENT', s.id, a])) } catch { r.subs.delete(to) }
    })
    ws.onClose(() => void r.subs.delete(ws))
  })

async function computer(browser: Browser, r: Relay) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await serve(c, r)
  const page = await c.newPage()
  page.setDefaultTimeout(8000)
  await page.goto(SITE + '?test&view=software')
  await page.getByRole('button', { name: 'Use practice tracks' }).click()
  await expect.poll(() => state<number>(page, "s.tracks.filter((t) => t.analysis === 'done').length"), { timeout: 20_000 }).toBe(3)
  await page.getByRole('button', { name: 'Load Practice House on deck 1' }).click()
  await expect.poll(() => status(page, 0).then((s) => s.loaded)).toBe(true)
  await page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await expect.poll(() => state(page, 's.link.state')).toBe('on')
  await expect(page.locator('.qr')).toBeVisible()
  const url = await state<string>(page, 's.link.urls[0]')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  return { page, c, url }
}
async function device(browser: Browser, r: Relay, url: string, ipad = false) {
  const [width, height] = ipad ? [1180, 746] : [390, 664]
  const c = await browser.newContext({ viewport: { width, height }, screen: { width, height }, hasTouch: true, isMobile: true, userAgent: (ipad ? devices['iPad Pro 11'] : devices['iPhone 14']).userAgent })
  await serve(c, r)
  const page = await c.newPage()
  page.setDefaultTimeout(8000)
  await page.goto(url.replace('remote.html', 'remote.html?test'))
  return { page, c, touch: fingers(await c.newCDPSession(page)) }
}
const connected = (p: Page) => expect(p.locator('.rmsg')).toHaveCount(0, { timeout: 10_000 })

test('from the website, an iPad and a phone control the computer with nothing installed', async ({ browser }) => {
  const r = relays()
  const pc = await computer(browser, r)
  expect(pc.url).toMatch(/^http:\/\/site\.localhost:4178\/remote\.html#[A-Z2-9]{16}$/)
  const [ipad, phone] = await Promise.all([device(browser, r, pc.url, true), device(browser, r, pc.url)])
  await connected(ipad.page); await connected(phone.page)
  expect((await state<{ name: string }[]>(pc.page, 's.link.devices')).map((d) => d.name).sort()).toEqual(['iPad', 'iPhone'])
  await phone.page.getByRole('button', { name: 'Play, deck 1' }).tap()
  await expect.poll(() => status(pc.page, 0).then((s) => s.playing)).toBe(true)
  const b = (await ipad.page.getByRole('slider', { name: 'Low EQ, deck 1' }).boundingBox())!, at = [b.x + b.width / 2, b.y + b.height / 2] as const
  await ipad.touch.down(1, ...at)
  for (let i = 1; i <= 10; i++) await ipad.touch.move([1, at[0] - i * 6, at[1]])
  await ipad.touch.up(1)
  await expect.poll(() => state<number>(pc.page, 's.mixer.eq[0][0]')).toBeLessThan(-0.3)
  await expect.poll(() => state(phone.page, 's.mixer')).toEqual(await state(pc.page, 's.mixer'))
  // The waveform is the biggest thing that is sent.
  await expect.poll(() => state(phone.page, '!!s.decks[0].wave && s.decks[0].wave.detail.length > 1000')).toBe(true)
  // The relays are only needed to meet: with all of them gone, everything goes on.
  r.up = false
  for (const ws of [...r.subs.keys()]) await ws.close()
  await phone.page.getByRole('button', { name: 'Pause, deck 1' }).tap()
  await expect.poll(() => status(pc.page, 0).then((s) => s.playing)).toBe(false)
  // And they never saw the code, a network address or anything about the music.
  const all = r.passed.join('\n')
  expect(r.passed.length).toBeGreaterThan(3)
  expect(all).not.toMatch(/candidate|fingerprint|Practice|iPad|iPhone|\d+\.\d+\.\d+\.\d+/)
  expect(all).not.toContain(pc.url.split('#')[1])
})

test('on the website, a lost device lets go, and both sides find each other again', async ({ browser }) => {
  const r = relays()
  const pc = await computer(browser, r)
  const d = await device(browser, r, pc.url)
  await connected(d.page)
  await d.page.getByRole('tab', { name: 'Deck 1' }).tap()
  const b = (await d.page.getByRole('button', { name: 'Cue, deck 1' }).boundingBox())!
  await d.touch.down(1, b.x + b.width / 2, b.y + b.height / 2)
  await expect.poll(() => status(pc.page, 0).then((s) => s.playing)).toBe(true)
  await d.c.close()
  await expect.poll(() => status(pc.page, 0).then((s) => s.playing), { timeout: 6000 }).toBe(false)
  await expect.poll(() => state(pc.page, 's.link.devices.length')).toBe(0)
  const e = await device(browser, r, pc.url)
  await connected(e.page)
  await pc.page.reload()
  await expect(e.page.getByText('Lost the computer')).toBeVisible({ timeout: 8000 })
  await expect(e.page.locator('.rmsg')).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => state(pc.page, 's.link.devices.length')).toBe(1)
  // A new code shuts the old one out.
  await pc.page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await pc.page.getByRole('button', { name: 'Make a new code' }).click()
  await expect(e.page.locator('.rmsg')).toBeVisible({ timeout: 8000 })
  await e.page.waitForTimeout(4000)
  expect(await state(pc.page, 's.link.devices.length')).toBe(0)
})

test('on the website, no internet gives a reason, and trying again works', async ({ browser }) => {
  const r = relays()
  r.up = false
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await serve(c, r)
  const page = await c.newPage()
  await page.goto(SITE + '?test&view=software')
  await page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await expect(page.getByText('Could not reach the internet')).toBeVisible({ timeout: 16_000 })
  r.up = true
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.qr')).toBeVisible({ timeout: 6000 })
})

test('on the website, a browser without direct connections gives the reason', async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await serve(c, relays())
  await c.addInitScript(() => void delete (window as any).RTCPeerConnection)
  const page = await c.newPage()
  await page.goto(SITE + 'remote.html#ABCDEFGH23456789')
  await expect(page.getByText('This browser can not connect')).toBeVisible()
  await page.goto(SITE + '?view=software')
  await page.getByRole('button', { name: 'Use an iPad or phone' }).click()
  await expect(page.getByText('does not allow direct connections')).toBeVisible()
})
