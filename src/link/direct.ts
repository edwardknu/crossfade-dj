import * as secp from '@noble/secp256k1'

/**
 * The link without anything installed. On the website there is no Crossfade server to pass messages along, so the two
 * browsers connect straight to each other (WebRTC). To find each other they swap two short notes, an offer and an
 * answer, through several public relays at once. The notes are encrypted with a key made from the code in the QR code,
 * which the relays never see. After that nothing goes through a relay.
 *
 * Both ends look like the WebSocket they replace, so host.ts and client.ts work the same either way.
 */
export interface Line {
  readyState: number
  onopen: (() => void) | null
  onmessage: ((e: MessageEvent<string>) => void) | null
  onclose: ((e: { code: number }) => void) | null
  send(text: string): void
  close(): void
}

/** Is this page the app on a website, rather than on the computer's own address? */
export const onWebsite = () => !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
/** Is this the touch page of a website? Crossfade on a computer serves its touch page at "/". */
export const direct = () => location.pathname.endsWith('/remote.html')
export const CODE_LENGTH = 16
/** Lockdown Mode on iPhones and some privacy settings switch direct connections off. */
export const canConnect = () => typeof RTCPeerConnection !== 'undefined' && !!globalThis.crypto?.subtle

export const RELAYS = ['nos.lol', 'relay.primal.net', 'relay.damus.io', 'nostr.mom', 'relay.snort.social', 'offchain.pub', 'relay.nostr.net', 'relay.ditto.pub'].map((h) => 'wss://' + h)
const RTC: RTCConfiguration = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] }
/** An ephemeral kind: relays pass these on and don't keep them. */
const KIND = 21473
const PING = 700
const SILENCE = 3000

type Note = { t: 'offer' | 'answer'; id: string; sdp: string }

const utf8 = (s: string) => new TextEncoder().encode(s)
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const sha = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const to64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''))
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export async function secrets(code: string) {
  const key = await crypto.subtle.importKey('raw', await sha(utf8('crossfade-dj key ' + code)), 'AES-GCM', false, ['encrypt', 'decrypt'])
  return {
    topic: hex(await sha(utf8('crossfade-dj topic ' + code))).slice(0, 32),
    async lock(x: unknown) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8(JSON.stringify(x))))
      const all = new Uint8Array(12 + data.length)
      all.set(iv)
      all.set(data, 12)
      return to64(all)
    },
    /** null for anything not written with the same code */
    async unlock(s: string): Promise<unknown> {
      try {
        const all = from64(s)
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))))
      } catch {
        return null
      }
    },
  }
}

/** Where the two find each other: every relay at once, reconnecting to those that drop. */
class Meeting {
  private socks = new Map<string, WebSocket>()
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private seen = new Set<string>()
  private sk = secp.utils.randomSecretKey()
  private pk = hex(secp.schnorr.getPublicKey(this.sk))
  private keys: Promise<Awaited<ReturnType<typeof secrets>>>
  private over = false
  constructor(code: string, private onNote: (n: Note) => void, private onReady: () => void) {
    this.keys = secrets(code)
    void this.keys.then(({ topic }) => !this.over && RELAYS.forEach((r) => this.join(r, topic, 2000)))
  }
  private join(url: string, topic: string, wait: number) {
    if (this.over) return
    const w = new WebSocket(url)
    this.socks.set(url, w)
    w.onopen = () => {
      wait = 2000
      w.send(JSON.stringify(['REQ', 'crossfade', { kinds: [KIND], '#x': [topic] }]))
      this.onReady()
    }
    w.onmessage = async (e) => {
      let m: unknown
      try {
        m = JSON.parse(String(e.data))
      } catch {
        return
      }
      const ev = Array.isArray(m) && m[0] === 'EVENT' ? (m[2] as { pubkey?: string; content?: string }) : null
      // The same note arrives from every relay.
      if (typeof ev?.content !== 'string' || ev.pubkey === this.pk || this.seen.has(ev.content)) return
      this.seen.add(ev.content)
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!)
      const n = (await (await this.keys).unlock(ev.content)) as Note | null
      if (!this.over && n && typeof n.id === 'string' && typeof n.sdp === 'string') this.onNote(n)
    }
    w.onclose = () => {
      if (this.over) return
      const t = setTimeout(() => (this.timers.delete(t), this.join(url, topic, Math.min(60_000, wait * 2))), wait)
      this.timers.add(t)
    }
  }
  async say(n: Note) {
    const { topic, lock } = await this.keys
    const ev = { pubkey: this.pk, created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [['x', topic]], content: await lock(n) }
    const id = await sha(utf8(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content])))
    const text = JSON.stringify(['EVENT', { ...ev, id: hex(id), sig: hex(await secp.schnorr.signAsync(id, this.sk)) }])
    for (const w of this.socks.values()) if (w.readyState === 1) w.send(text)
  }
  close() {
    this.over = true
    this.timers.forEach(clearTimeout)
    this.socks.forEach((w) => w.close())
  }
}

/** One long note instead of many small ones: waits until the browser knows its own addresses, but not for long. */
const described = (pc: RTCPeerConnection) =>
  new Promise<string>((ok) => {
    const done = () => {
      clearTimeout(t)
      ok(pc.localDescription?.sdp ?? '')
    }
    const t = setTimeout(done, 1500)
    pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && done()
    if (pc.iceGatheringState === 'complete') done()
  })

/** Browsers limit how long one message may be, so long ones go in pieces: "+" means more follows, "=" is the end. */
const PIECE = 16_000
export function pieces(text: string): string[] {
  const out: string[] = []
  for (let i = 0; i + PIECE < text.length; i += PIECE) out.push('+' + text.slice(i, i + PIECE))
  out.push('=' + text.slice(out.length * PIECE))
  return out
}
export function joiner(whole: (text: string) => void) {
  let had = ''
  return (part: string) => {
    if (part[0] !== '+' && part[0] !== '=') return // a ping
    had += part.slice(1)
    if (had.length > 4_000_000) had = ''
    if (part[0] === '+') return
    const text = had
    had = ''
    whole(text)
  }
}
const put = (dc: RTCDataChannel, text: string) => pieces(text).forEach((p) => dc.send(p))
const newId = () => hex(crypto.getRandomValues(new Uint8Array(8)))

interface Peer {
  pc: RTCPeerConnection
  dc?: RTCDataChannel
  answer?: Promise<string>
  heard: number
  joined: boolean
}

/** The computer's end. Speaks like the relay in server/link.ts: "id|message" for one device, "*|message" for all. */
export class DirectHost implements Line {
  readyState = 0
  onopen: Line['onopen'] = null
  onmessage: Line['onmessage'] = null
  onclose: Line['onclose'] = null
  private peers = new Map<string, Peer>()
  private meet?: Meeting
  private watch = setInterval(() => this.check(), 500)
  private late?: ReturnType<typeof setTimeout>
  constructor() {
    queueMicrotask(() => {
      if (this.readyState === 3) return
      this.readyState = 1
      this.onopen?.()
    })
  }
  private tell(m: unknown) {
    if (this.readyState === 1) this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) } as MessageEvent<string>)
  }
  send(text: string) {
    if (!this.meet) return this.open((JSON.parse(text) as { code: string }).code)
    const cut = text.indexOf('|')
    const to = text.slice(0, cut)
    const body = text.slice(cut + 1)
    for (const [id, p] of this.peers) {
      if (!p.joined || p.dc?.readyState !== 'open' || (to !== '*' && to !== id)) continue
      // Far behind means asleep or out of range. Dropping it lets it start fresh when it comes back.
      if (p.dc.bufferedAmount > 1_500_000) this.drop(id)
      else put(p.dc, body)
    }
  }
  private open(code: string) {
    if (!canConnect()) {
      this.tell({ t: 'error', text: 'This browser does not allow direct connections between devices (WebRTC). Turn that on in its privacy settings, or use Chrome or Edge.' })
      return this.close()
    }
    let ready = false
    this.meet = new Meeting(code, (n) => n.t === 'offer' && void this.offered(n), () => {
      clearTimeout(this.late)
      if (ready) return
      ready = true
      this.tell({ t: 'opened', urls: [new URL('./remote.html#' + code, location.href.split(/[?#]/)[0]).href] })
    })
    this.late = setTimeout(() => {
      this.tell({ t: 'error', text: 'Could not reach the internet to set up the link. Check your connection, or turn off a VPN or blocker for this page, and try again.' })
      this.close()
    }, 12_000)
  }
  private async offered(n: Note) {
    let p = this.peers.get(n.id)
    if (!p) {
      if (this.peers.size >= 12) return
      const pc = new RTCPeerConnection(RTC)
      const mine: Peer = (p = { pc, heard: performance.now() + 15_000, joined: false }) // time to connect
      this.peers.set(n.id, p)
      pc.ondatachannel = ({ channel }) => {
        mine.dc = channel
        const take = joiner((text) => {
          if (mine.joined) return this.tell(n.id + '|' + text)
          mine.joined = true
          let name = 'Device'
          try {
            name = String((JSON.parse(text) as { name?: unknown }).name ?? '').replace(/[^\w ]/g, '').slice(0, 24) || name
          } catch {
            /* keep the plain name */
          }
          put(channel, JSON.stringify({ id: n.id }))
          this.tell({ t: 'join', id: n.id, name })
        })
        channel.onmessage = (e: MessageEvent<string>) => {
          mine.heard = performance.now()
          take(String(e.data))
        }
        channel.onclose = () => this.drop(n.id)
      }
      p.answer = (async () => {
        await pc.setRemoteDescription({ type: 'offer', sdp: n.sdp })
        await pc.setLocalDescription()
        return described(pc)
      })()
    }
    // The device repeats its offer until it hears back, so the answer may have to be repeated too.
    try {
      const sdp = await p.answer!
      if (sdp && this.peers.has(n.id)) await this.meet?.say({ t: 'answer', id: n.id, sdp })
    } catch {
      this.drop(n.id)
    }
  }
  private check() {
    const now = performance.now()
    for (const [id, p] of this.peers) if (now - p.heard > SILENCE) this.drop(id)
  }
  private drop(id: string) {
    const p = this.peers.get(id)
    if (!p) return
    this.peers.delete(id)
    p.pc.close()
    if (p.joined) this.tell({ t: 'leave', id })
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    clearInterval(this.watch)
    clearTimeout(this.late)
    this.meet?.close()
    for (const p of this.peers.values()) p.pc.close()
    this.peers.clear()
    this.onclose?.({ code: 1000 })
  }
}

/** Close code: the computer answered, but the network does not let the two talk. */
export const BLOCKED = 4002

/** The iPad's or phone's end. */
export class DirectDevice implements Line {
  readyState = 0
  onopen: Line['onopen'] = null
  onmessage: Line['onmessage'] = null
  onclose: Line['onclose'] = null
  private pc = new RTCPeerConnection(RTC)
  private dc = this.pc.createDataChannel('crossfade')
  private meet: Meeting
  private offer?: Note
  private timers: ReturnType<typeof setInterval>[] = []
  constructor(code: string) {
    const id = newId()
    const ask = () => this.offer && this.readyState === 0 && void this.meet.say(this.offer)
    this.meet = new Meeting(code, (n) => n.t === 'answer' && n.id === id && void this.answered(n.sdp), () => ask())
    void (async () => {
      await this.pc.setLocalDescription()
      this.offer = { t: 'offer', id, sdp: await described(this.pc) }
      ask()
    })().catch(() => this.end(1011))
    this.timers.push(setInterval(ask, 2500))
    const take = joiner((data) => this.onmessage?.({ data } as MessageEvent<string>))
    this.dc.onmessage = (e: MessageEvent<string>) => take(String(e.data))
    this.dc.onopen = () => {
      this.readyState = 1
      this.meet.close()
      this.timers.push(setInterval(() => this.dc.readyState === 'open' && this.dc.send('.'), PING))
      this.onopen?.()
    }
    this.dc.onclose = () => this.end(1006)
    this.pc.onconnectionstatechange = () => this.pc.connectionState === 'failed' && this.end(this.readyState ? 1006 : BLOCKED)
  }
  private async answered(sdp: string) {
    if (this.pc.signalingState !== 'have-local-offer') return
    this.timers.push(setTimeout(() => !this.readyState && this.end(BLOCKED), 12_000))
    await this.pc.setRemoteDescription({ type: 'answer', sdp }).catch(() => this.end(1011))
  }
  send(text: string) {
    if (this.dc.readyState === 'open') put(this.dc, text)
  }
  close() {
    this.end(1000)
  }
  private end(code: number) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.timers.forEach(clearInterval)
    this.meet.close()
    this.pc.close()
    this.onclose?.({ code })
  }
}
