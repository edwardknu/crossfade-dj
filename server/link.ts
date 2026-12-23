import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import type { Plugin } from 'vite'

/**
 * Passes messages between the Crossfade page on this computer and iPads or phones on the same network.
 *
 * Nothing is open to the network until the page asks for it. Then one extra address appears that serves only the
 * touch page, and a device must know the page's code to be let in. It closes again when the page lets go.
 */
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }

interface Device { id: string; ws: WebSocket }
interface Room { host: WebSocket | null; devices: Map<string, Device>; closing?: ReturnType<typeof setTimeout> }

/** This computer's addresses on home networks. Virtual ones (WSL, VPNs, virtual machines) go last. */
export function addresses(all = networkInterfaces()): string[] {
  const list: { a: string; odd: number }[] = []
  for (const [name, nets] of Object.entries(all))
    for (const n of nets ?? []) {
      if (n.family !== 'IPv4' || n.internal || n.address.startsWith('169.254.')) continue
      const virtual = /vethernet|wsl|hyper-v|virtual|vmware|vbox|docker|tailscale|zerotier|vpn|tun|tap|bridge|utun|br-/i.test(name) ? 2 : 0
      list.push({ a: n.address, odd: virtual + (/^(192\.168|10)\./.test(n.address) ? 0 : 1) })
    }
  return list.sort((x, y) => x.odd - y.odd).map((x) => x.a)
}

export class LinkRelay {
  private rooms = new Map<string, Room>()
  private lan: Server | null = null
  private port = 0
  private wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1 << 20 })
  private nextId = 1
  private wrong: number[] = []
  private beat: ReturnType<typeof setInterval> | null = null
  constructor(private files: string, private wantPort: number, private hostWait = 60_000) {}

  /** The page on this computer. Only accepted from this computer, and only from our own page. */
  upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/__link') return
    const from = req.socket.remoteAddress ?? ''
    const own = from === '::1' || from === '127.0.0.1' || from === '::ffff:127.0.0.1'
    if (!own || !sameOrigin(req)) return void socket.destroy()
    this.wss.handleUpgrade(req, socket, head, (ws) => this.host(ws))
  }

  private host(ws: WebSocket) {
    let room: Room | null = null
    let code = ''
    ws.on('error', () => {})
    ws.on('message', async (data) => {
      const text = String(data)
      if (room) {
        // "id|message", or "*|message" for everyone
        const cut = text.indexOf('|')
        const to = text.slice(0, cut)
        const body = text.slice(cut + 1)
        for (const d of to === '*' ? room.devices.values() : [room.devices.get(to)]) if (d) this.give(d, body)
        return
      }
      const m = safe(text) as { t?: string; code?: string } | null
      if (m?.t !== 'open' || !/^[A-Z2-9]{8}$/.test(m.code ?? '')) return ws.close()
      code = m.code!
      const was = this.rooms.get(code)
      if (was?.host) was.host.close()
      clearTimeout(was?.closing)
      room = was ?? { host: null, devices: new Map() }
      room.host = ws
      this.rooms.set(code, room)
      const err = await this.listen()
      if (err) {
        ws.send(JSON.stringify({ t: 'error', text: err }))
        return ws.close()
      }
      const at = addresses()
      if (!at.length) {
        ws.send(JSON.stringify({ t: 'error', text: 'This computer is not on a network. Connect it to the same Wi-Fi or router as your iPad or phone.' }))
        return ws.close()
      }
      ws.send(JSON.stringify({ t: 'opened', urls: at.map((a) => `http://${a}:${this.port}/#${code}`) }))
      for (const d of room.devices.values()) ws.send(JSON.stringify({ t: 'join', id: d.id, name: names.get(d.ws) }))
    })
    ws.on('close', () => {
      if (!room || room.host !== ws) return
      room.host = null
      for (const d of room.devices.values()) this.give(d, '{"away":true}')
      // A page reload takes a moment. After that, close up.
      const r = room
      r.closing = setTimeout(() => {
        for (const d of r.devices.values()) d.ws.close()
        this.rooms.delete(code)
        if (!this.rooms.size) this.shut()
      }, this.hostWait)
      r.closing.unref?.()
    })
  }

  private give(d: Device, body: string) {
    if (d.ws.readyState !== 1) return
    // Far behind means asleep or out of range. Dropping it lets it start fresh when it comes back.
    if (d.ws.bufferedAmount > 1_500_000) return d.ws.terminate()
    d.ws.send(body)
  }

  private device(ws: WebSocket) {
    let room: Room | undefined
    const id = 'd' + this.nextId++
    const late = setTimeout(() => ws.close(4001), 4000)
    ws.on('error', () => {})
    ws.on('pong', () => alive.add(ws))
    alive.add(ws)
    ws.on('message', (data) => {
      const text = String(data)
      if (room) return void (room.host?.readyState === 1 && room.host.send(id + '|' + text))
      clearTimeout(late)
      const m = safe(text) as { code?: unknown; name?: unknown } | null
      const now = Date.now()
      this.wrong = this.wrong.filter((t) => now - t < 60_000)
      const found = this.wrong.length < 30 ? this.rooms.get(String(m?.code)) : undefined
      if (!found) {
        this.wrong.push(now)
        return ws.close(4001)
      }
      room = found
      names.set(ws, String(m!.name ?? 'Device').replace(/[^\w ]/g, '').slice(0, 24) || 'Device')
      room.devices.set(id, { id, ws })
      ws.send(JSON.stringify({ id }))
      if (room.host?.readyState === 1) room.host.send(JSON.stringify({ t: 'join', id, name: names.get(ws) }))
      else ws.send('{"away":true}')
    })
    ws.on('close', () => {
      clearTimeout(late)
      if (!room?.devices.delete(id)) return
      if (room.host?.readyState === 1) room.host.send(JSON.stringify({ t: 'leave', id }))
    })
  }

  private starting: Promise<string | null> | null = null
  private listen(): Promise<string | null> {
    if (this.lan) return Promise.resolve(null)
    return (this.starting ??= this.open().finally(() => (this.starting = null)))
  }
  private async open(): Promise<string | null> {
    if (!existsSync(join(this.files, 'remote.html'))) return 'The touch page has not been built yet. Close Crossfade, run "npm.cmd run build" in its folder, and start it again.'
    for (let k = 0; k < 6; k++) {
      const s = createServer((req, res) => this.serve(req.url ?? '/', req.method ?? 'GET', res))
      s.on('upgrade', (req, socket, head) => {
        if (new URL(req.url ?? '/', 'http://x').pathname !== '/link' || !sameOrigin(req)) return void socket.destroy()
        this.wss.handleUpgrade(req, socket, head, (ws) => this.device(ws))
      })
      s.on('connection', (c) => c.setNoDelay(true))
      const ok = await new Promise<boolean>((done) => {
        s.once('error', () => done(false))
        s.listen(this.wantPort + k, '0.0.0.0', () => done(true))
      })
      if (!ok) continue
      this.lan = s
      this.port = this.wantPort + k
      this.beat = setInterval(() => {
        for (const r of this.rooms.values())
          for (const d of r.devices.values()) {
            if (!alive.delete(d.ws)) d.ws.terminate()
            else d.ws.ping()
          }
      }, 1500)
      return null
    }
    return 'No free address was found for the link. Restart Crossfade and try again.'
  }

  private serve(url: string, method: string, res: import('node:http').ServerResponse) {
    const path = decode(url.split(/[?#]/)[0])
    const name = path === '/' ? 'remote.html' : path?.slice(1)
    const root = resolve(this.files)
    const file = name && resolve(root, normalize(name))
    // Only the touch page, its assets and the icons.
    const fits = file && file.startsWith(root + sep) && (name === 'remote.html' || name.startsWith('assets/') || /^icon[\w-]*\.(png|svg)$/.test(name))
    if (method !== 'GET' || !fits || !TYPES[extname(file)] || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end('Not found')
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)], 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cache-Control': name.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-store',
    })
    res.end(readFileSync(file))
  }

  private shut() {
    if (this.beat) clearInterval(this.beat)
    this.lan?.closeAllConnections()
    this.lan?.close()
    this.lan = null
  }
  close() {
    for (const r of this.rooms.values()) {
      clearTimeout(r.closing)
      r.host?.terminate()
      for (const d of r.devices.values()) d.ws.terminate()
    }
    this.rooms.clear()
    this.shut()
  }
  /** for tests: is anything open to the network? */
  get listening() {
    return this.lan ? this.port : 0
  }
}

const names = new WeakMap<WebSocket, string>()
const alive = new WeakSet<WebSocket>()
const safe = (t: string): unknown => {
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}
const decode = (t: string) => {
  try {
    return decodeURIComponent(t)
  } catch {
    return null
  }
}
/** Other web pages open in a browser must not be able to connect. */
function sameOrigin(req: IncomingMessage) {
  try {
    return new URL(req.headers.origin ?? '').host === req.headers.host
  } catch {
    return false
  }
}

export function linkPlugin(): Plugin {
  const attach = (http: Server | null | undefined, root: string, outDir: string, port: number) => {
    if (!http) return
    const relay = new LinkRelay(resolve(root, outDir), port + 2)
    http.on('upgrade', relay.upgrade as never)
    http.on('close', () => relay.close())
  }
  return {
    name: 'device-link',
    configureServer: (s) => attach(s.httpServer as Server | null, s.config.root, s.config.build.outDir, s.config.server.port ?? 4747),
    configurePreviewServer: (s) => attach(s.httpServer as Server, s.config.root, s.config.build.outDir, s.config.preview.port ?? 4747),
  }
}
