import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { addresses, LinkRelay } from '../server/link'
import { allowed, packStatus, unpackStatus } from '../src/link/protocol'

describe('what a device may do', () => {
  it('accepts the controls', () => {
    for (const c of [['togglePlay', 0], ['setEq', 1, 2, -0.5], ['padDown', 0, 7], ['patchMixer', { master: 0.5 }], ['setRack', 0, { depth: 1 }], ['turn', { t: 'scratchMove', d: 1, v: 0.1 }], ['toggleGuide'], ['browseBy', -1], ['patchDeck', 0, { vinyl: false }]]) expect(allowed(c), JSON.stringify(c)).toBe(true)
  })
  it('refuses everything else', () => {
    for (const c of [
      null, 'togglePlay', [], ['deleteTracks', ['x']], ['constructor'], ['__proto__', 0], ['toString'], ['togglePlay'], ['togglePlay', 2], ['togglePlay', 0, 1], ['setEq', 0, 3, 0], ['setEq', 0, 1, null], ['setXf', '1'],
      ['padDown', 0, 8], ['padDown', 0, 1.5], ['setPadMode', 0, 'x'], ['patchMixer', { sampler: 1 }], ['patchMixer', { master: 9 }], ['patchMixer', []], ['patchDeck', 0, { track: null }], ['setRack', 0, { slots: [] }],
      ['turn', { t: 'load', d: 0 }], ['turn', { t: 'scratchMove', d: 0 }], ['toggleOpt', 0, 'track'], ['eject', '0'],
    ]) expect(allowed(c), JSON.stringify(c)).toBe(false)
  })
  it('keeps "none" readings across JSON', () => {
    const s = { loaded: true, playing: true, pos: 1, rate: 1, tempo: 1, loopOn: false, loopStart: 0, loopEnd: 0, scratching: false, slipPos: NaN, synced: false, phaseMs: 3 }
    expect(unpackStatus(JSON.parse(JSON.stringify(packStatus(s))))).toEqual(s)
  })
})

it('offers the home network address before virtual ones', () => {
  const n = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never
  expect(addresses({ 'vEthernet (WSL)': n('172.20.0.1'), Tailscale: n('100.64.0.2'), Loopback: n('127.0.0.1', true), old: n('169.254.3.3'), 'Wi-Fi': n('192.168.1.20') })).toEqual(['192.168.1.20', '172.20.0.1', '100.64.0.2'])
})

describe('relay', () => {
  let dir: string, http: Server, relay: LinkRelay, base: string
  const opened: WebSocket[] = []
  const ws = (url: string, origin: string) => { const w = new WebSocket(url, { origin }); opened.push(w); return w }
  const next = (w: WebSocket) => new Promise<string>((ok) => w.once('message', (d) => ok(String(d))))
  const closed = (w: WebSocket) => new Promise<number>((ok) => { w.once('close', ok); w.on('error', () => ok(-1)) })
  const get = (port: number, path: string) => new Promise<[number, string]>((ok) => request({ port, path, host: '127.0.0.1' }, (r) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => ok([r.statusCode!, t])) }).end())
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'link-'))
    mkdirSync(join(dir, 'dist/assets'), { recursive: true })
    writeFileSync(join(dir, 'secret.js'), 'secret')
    writeFileSync(join(dir, 'dist/index.html'), 'app')
    writeFileSync(join(dir, 'dist/remote.html'), 'touch page')
    writeFileSync(join(dir, 'dist/assets/a.js'), 'ok')
    relay = new LinkRelay(join(dir, 'dist'), 24749, 300)
    http = createServer().on('upgrade', relay.upgrade)
    await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok))
    base = `127.0.0.1:${(http.address() as AddressInfo).port}`
  })
  afterAll(() => {
    opened.forEach((w) => w.terminate())
    relay.close()
    http.close()
    rmSync(dir, { recursive: true })
  })
  const host = async (code: string) => {
    const w = ws(`ws://${base}/__link`, `http://${base}`)
    await new Promise((ok) => w.once('open', ok))
    w.send(JSON.stringify({ t: 'open', code }))
    const m = JSON.parse(await next(w))
    expect(m.t).toBe('opened')
    return w
  }
  it('is closed until asked, serves only the touch page, checks codes, and closes again', async () => {
    expect(relay.listening).toBe(0)
    // Another website open in the browser can't use it.
    expect(await closed(ws(`ws://${base}/__link`, 'http://evil.example'))).not.toBe(1000)
    expect(relay.listening).toBe(0)
    const h = await host('ABCD2345')
    const port = relay.listening
    expect(port).toBeGreaterThan(0)
    expect(await get(port, '/')).toEqual([200, 'touch page'])
    expect(await get(port, '/assets/a.js')).toEqual([200, 'ok'])
    for (const bad of ['/index.html', '/secret.js', '/../secret.js', '/assets/../../secret.js', '/assets/%2e%2e/%2e%2e/secret.js', '/assets/..%5c..%5csecret.js', '/%', '/assets/']) expect((await get(port, bad))[0], bad).toBe(404)

    const dev = `ws://127.0.0.1:${port}/link`, from = `http://127.0.0.1:${port}`
    const wrong = ws(dev, from)
    wrong.on('open', () => wrong.send(JSON.stringify({ code: 'WRONG222' })))
    expect(await closed(wrong)).toBe(4001)
    expect(await closed(ws(dev, 'http://evil.example'))).not.toBe(4001)

    const d = ws(dev, from)
    const joined = next(h)
    d.on('open', () => d.send(JSON.stringify({ code: 'ABCD2345', name: 'iPad <b>' })))
    const { id } = JSON.parse(await next(d))
    expect(JSON.parse(await joined)).toEqual({ t: 'join', id, name: 'iPad b' })
    const got = next(h)
    d.send('{"n":1,"c":[]}')
    expect(await got).toBe(`${id}|{"n":1,"c":[]}`)
    const back = next(d)
    h.send('*|{"s":1}')
    expect(await back).toBe('{"s":1}')

    // The computer's page reloads: the device hears about it, then is let go when the page stays away.
    const away = next(d), end = closed(d)
    h.close()
    expect(await away).toBe('{"away":true}')
    await end
    expect(relay.listening).toBe(0)
  })
  it('stops guessing', async () => {
    await host('EFGH2345')
    const port = relay.listening, from = `http://127.0.0.1:${port}`
    const attempt = async (code: string) => {
      const w = ws(`ws://127.0.0.1:${port}/link`, from)
      w.on('open', () => w.send(JSON.stringify({ code })))
      return Promise.race([closed(w), next(w)])
    }
    for (let i = 0; i < 30; i++) await attempt('NOPE2222')
    expect(await attempt('EFGH2345')).toBe(4001) // even the right code has to wait a minute now
  })
})
