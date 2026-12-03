import { existsSync, readFileSync, statSync } from 'fs'
import { inflateSync } from 'zlib'

const ESC = '\x1b'
const PASSTHROUGH = `${ESC}Ptmux;`
const APC = `${ESC}_G`
const MAX_PENDING_CHARS = 32 * 1024 * 1024
const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const MAX_IMAGES_PER_PANE = 64

export interface KittyImage {
  png: Buffer
  cols?: number
  rows?: number
  version: number
}

export type Rgba = (raw: Buffer, width: number, height: number, channels: 3 | 4) => Buffer | null

/** tmux control mode escapes bytes below 0x20 and `\` as `\ooo` octal in `%output`. */
export function decodeControlOutput(payload: string): string {
  return payload.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
}

type Keys = Record<string, string>

function parseKeys(head: string): Keys {
  const keys: Keys = {}
  for (const part of head.split(',')) {
    const eq = part.indexOf('=')
    if (eq > 0) keys[part.slice(0, eq)] = part.slice(eq + 1)
  }
  return keys
}

function apcCommands(body: string): string[] {
  const out: string[] = []
  let at = body.indexOf(APC)
  while (at >= 0) {
    const end = body.indexOf(`${ESC}\\`, at + APC.length)
    if (end < 0) break
    out.push(body.slice(at + APC.length, end))
    at = body.indexOf(APC, end + 2)
  }
  return out
}

let nextVersion = 1

export class KittyPane {
  private buf = ''
  private pending: { keys: Keys; data: string[] } | null = null
  readonly images = new Map<number, KittyImage>()

  constructor(private toPng: Rgba) {}

  feed(text: string): boolean {
    this.buf += text
    let changed = false
    for (;;) {
      const at = this.nextStart()
      if (at < 0) {
        this.buf = this.markerTail()
        return changed
      }
      const wrapped = this.buf.startsWith(PASSTHROUGH, at)
      const end = wrapped ? this.passthroughEnd(at + PASSTHROUGH.length) : this.buf.indexOf(`${ESC}\\`, at + APC.length)
      if (end < 0) {
        this.buf = this.buf.slice(at)
        if (this.buf.length > MAX_PENDING_CHARS) this.buf = ''
        return changed
      }
      const body = wrapped ? this.buf.slice(at + PASSTHROUGH.length, end).replaceAll(ESC + ESC, ESC) : this.buf.slice(at, end + 2)
      this.buf = this.buf.slice(end + 2)
      for (const raw of apcCommands(body)) changed = this.command(raw) || changed
    }
  }

  private markerTail(): string {
    for (let n = Math.min(PASSTHROUGH.length - 1, this.buf.length); n > 0; n--) {
      const tail = this.buf.slice(-n)
      if (PASSTHROUGH.startsWith(tail) || APC.startsWith(tail)) return tail
    }
    return ''
  }

  private nextStart(): number {
    const a = this.buf.indexOf(PASSTHROUGH)
    const b = this.buf.indexOf(APC)
    return a < 0 ? b : b < 0 ? a : Math.min(a, b)
  }

  private passthroughEnd(from: number): number {
    for (let i = from; i < this.buf.length - 1; i++) {
      if (this.buf[i] !== ESC) continue
      if (this.buf[i + 1] === ESC) i++
      else if (this.buf[i + 1] === '\\') return i
    }
    return -1
  }

  private command(raw: string): boolean {
    const semi = raw.indexOf(';')
    const keys = parseKeys(semi < 0 ? raw : raw.slice(0, semi))
    const data = semi < 0 ? '' : raw.slice(semi + 1)
    if (this.pending) {
      this.pending.data.push(data)
      if (keys.m === '1') return false
      const done = this.pending
      this.pending = null
      return this.finish(done.keys, done.data.join(''))
    }
    if (keys.m === '1') {
      this.pending = { keys, data: [data] }
      return false
    }
    return this.finish(keys, data)
  }

  private finish(keys: Keys, data: string): boolean {
    const action = keys.a ?? 't'
    const id = Number(keys.i)
    if (action === 'd') return this.remove(keys)
    if (!Number.isInteger(id) || id <= 0) return false
    const cols = Number(keys.c) || undefined
    const rows = Number(keys.r) || undefined
    if (action === 'p') {
      const image = this.images.get(id)
      if (!image) return false
      this.images.set(id, { ...image, cols: cols ?? image.cols, rows: rows ?? image.rows, version: nextVersion++ })
      return true
    }
    if (action !== 't' && action !== 'T') return false
    const png = this.decode(keys, data)
    if (!png) return false
    this.images.delete(id)
    this.images.set(id, { png, cols, rows, version: nextVersion++ })
    while (this.images.size > MAX_IMAGES_PER_PANE) this.images.delete(this.images.keys().next().value!)
    return true
  }

  private decode(keys: Keys, data: string): Buffer | null {
    let bytes: Buffer
    const medium = keys.t ?? 'd'
    if (medium === 'd') bytes = Buffer.from(data, 'base64')
    else if (medium === 'f' || medium === 't') {
      const path = Buffer.from(data, 'base64').toString('utf8')
      if (!path.startsWith('/') || !existsSync(path) || !statSync(path).isFile() || statSync(path).size > MAX_IMAGE_BYTES) return null
      bytes = readFileSync(path)
    } else return null
    if (keys.o === 'z') {
      try {
        bytes = inflateSync(bytes)
      } catch {
        return null
      }
    }
    if (bytes.length > MAX_IMAGE_BYTES) return null
    const format = keys.f ?? '32'
    if (format === '100') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? bytes : null
    const width = Number(keys.s)
    const height = Number(keys.v)
    const channels = format === '24' ? 3 : format === '32' ? 4 : 0
    if (!channels || !width || !height || bytes.length < width * height * channels) return null
    return this.toPng(bytes, width, height, channels)
  }

  private remove(keys: Keys): boolean {
    const what = keys.d ?? 'a'
    if (what === 'I') return this.images.delete(Number(keys.i))
    if (what === 'A') {
      const had = this.images.size > 0
      this.images.clear()
      return had
    }
    return false
  }
}
