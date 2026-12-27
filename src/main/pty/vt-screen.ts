import { Unicode11Addon } from '@xterm/addon-unicode11'
import { Terminal, type IBufferCell, type IBufferLine } from '@xterm/headless'
import { deflateSync } from 'zlib'
import { KittyPane, type KittyImage } from '../agent-relay/kitty-images'
import type { PaneScreen, PaneScreenFind, PaneScreenMatch } from '../agent-relay/picker-keys'

const UNICODE_VERSION = '11'
const DEFAULT_COLS = 120
const DEFAULT_ROWS = 36
const SCROLLBACK = 5000
const FIND_MATCH_LIMIT = 500

export interface VtModes {
  bracketedPaste: boolean
  appCursor: boolean
  mouseTracking: 'none' | 'x10' | 'vt200' | 'drag' | 'any'
}

interface CellStyle {
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  inverse: boolean
  fgMode: number
  fg: number
  bgMode: number
  bg: number
}

const DEFAULT_STYLE: CellStyle = {
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
  fgMode: 0,
  fg: -1,
  bgMode: 0,
  bg: -1
}

function readStyle(cell: IBufferCell): CellStyle {
  return {
    bold: cell.isBold() !== 0,
    dim: cell.isDim() !== 0,
    italic: cell.isItalic() !== 0,
    underline: cell.isUnderline() !== 0,
    inverse: cell.isInverse() !== 0,
    fgMode: cell.isFgRGB() ? 2 : cell.isFgPalette() ? 1 : 0,
    fg: cell.isFgDefault() ? -1 : cell.getFgColor(),
    bgMode: cell.isBgRGB() ? 2 : cell.isBgPalette() ? 1 : 0,
    bg: cell.isBgDefault() ? -1 : cell.getBgColor()
  }
}

function sameStyle(a: CellStyle, b: CellStyle): boolean {
  return (
    a.bold === b.bold &&
    a.dim === b.dim &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.inverse === b.inverse &&
    a.fgMode === b.fgMode &&
    a.fg === b.fg &&
    a.bgMode === b.bgMode &&
    a.bg === b.bg
  )
}

function sgrFor(style: CellStyle): string {
  if (sameStyle(style, DEFAULT_STYLE)) return '\x1b[0m'
  const codes: number[] = [0]
  if (style.bold) codes.push(1)
  if (style.dim) codes.push(2)
  if (style.italic) codes.push(3)
  if (style.underline) codes.push(4)
  if (style.inverse) codes.push(7)
  if (style.fgMode === 1) {
    if (style.fg < 8) codes.push(30 + style.fg)
    else if (style.fg < 16) codes.push(90 + style.fg - 8)
    else codes.push(38, 5, style.fg)
  } else if (style.fgMode === 2) {
    codes.push(38, 2, (style.fg >> 16) & 255, (style.fg >> 8) & 255, style.fg & 255)
  }
  if (style.bgMode === 1) {
    if (style.bg < 8) codes.push(40 + style.bg)
    else if (style.bg < 16) codes.push(100 + style.bg - 8)
    else codes.push(48, 5, style.bg)
  } else if (style.bgMode === 2) {
    codes.push(48, 2, (style.bg >> 16) & 255, (style.bg >> 8) & 255, style.bg & 255)
  }
  return `\x1b[${codes.join(';')}m`
}

function serializeLine(line: IBufferLine | undefined, cols: number, reuse: IBufferCell): string {
  if (!line) return ''
  let lastNonEmpty = -1
  for (let x = 0; x < cols; x++) {
    const cell = line.getCell(x, reuse)
    if (!cell) continue
    const ch = cell.getChars()
    if ((ch !== '' && ch !== ' ') || !cell.isBgDefault() || cell.isInverse() !== 0 || cell.isUnderline() !== 0) {
      lastNonEmpty = x
    }
  }
  if (lastNonEmpty < 0) return ''
  let out = ''
  let active = DEFAULT_STYLE
  for (let x = 0; x <= lastNonEmpty; x++) {
    const cell = line.getCell(x, reuse)
    if (!cell) continue
    const w = cell.getWidth()
    if (w === 0) continue
    const style = readStyle(cell)
    if (!sameStyle(style, active)) {
      out += sgrFor(style)
      active = style
    }
    const ch = cell.getChars()
    out += ch === '' ? ' ' : ch
  }
  if (!sameStyle(active, DEFAULT_STYLE)) out += '\x1b[0m'
  return out
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let j = 0; j < 8; j++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC32_TABLE[i] = c >>> 0
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crc])
}

function toPng(raw: Buffer, width: number, height: number, channels: 3 | 4): Buffer | null {
  if (width <= 0 || height <= 0 || raw.length < width * height * channels) return null
  try {
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(width, 0)
    ihdr.writeUInt32BE(height, 4)
    ihdr[8] = 8
    ihdr[9] = channels === 4 ? 6 : 2
    const stride = width * channels
    const scanlines = Buffer.alloc((stride + 1) * height)
    for (let y = 0; y < height; y++) {
      raw.copy(scanlines, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
    }
    return Buffer.concat([
      PNG_SIGNATURE,
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', deflateSync(scanlines)),
      pngChunk('IEND', Buffer.alloc(0))
    ])
  } catch {
    return null
  }
}

export class VtScreen {
  private readonly term: Terminal
  private readonly kitty = new KittyPane(toPng)

  constructor(cols = DEFAULT_COLS, rows = DEFAULT_ROWS) {
    this.term = new Terminal({
      cols,
      rows,
      scrollback: SCROLLBACK,
      allowProposedApi: true
    })
    this.term.loadAddon(new Unicode11Addon())
    this.term.unicode.activeVersion = UNICODE_VERSION
  }

  write(data: string, onDone?: () => void): void {
    this.kitty.feed(data)
    this.term.write(data, onDone)
  }

  resize(cols: number, rows: number): void {
    const c = Math.max(20, Math.min(400, Math.floor(cols)))
    const r = Math.max(4, Math.min(200, Math.floor(rows)))
    if (c === this.term.cols && r === this.term.rows) return
    this.term.resize(c, r)
  }

  get cols(): number {
    return this.term.cols
  }

  get rows(): number {
    return this.term.rows
  }

  modes(): VtModes {
    return {
      bracketedPaste: this.term.modes.bracketedPasteMode,
      appCursor: this.term.modes.applicationCursorKeysMode,
      mouseTracking: this.term.modes.mouseTrackingMode
    }
  }

  imageVersions(): Record<number, number> | undefined {
    if (!this.kitty.images.size) return undefined
    return Object.fromEntries([...this.kitty.images].map(([id, image]) => [id, image.version]))
  }

  image(id: number): KittyImage | undefined {
    return this.kitty.images.get(id)
  }

  captureScreen(back = 0): PaneScreen {
    const buf = this.term.buffer.active
    const alt = buf.type === 'alternate'
    const history = alt ? 0 : buf.baseY
    const offset = alt ? 0 : Math.min(Math.max(0, Math.floor(back)), history)
    const startRow = Math.max(0, buf.baseY - offset)
    const reuse = buf.getNullCell()
    const lines: string[] = []
    for (let y = 0; y < this.term.rows; y++) {
      lines.push(serializeLine(buf.getLine(startRow + y), this.term.cols, reuse))
    }
    return {
      text: lines.join('\n'),
      cols: this.term.cols,
      rows: this.term.rows,
      cursor: offset === 0 ? { x: buf.cursorX, y: buf.cursorY } : undefined,
      history,
      alt,
      streamed: true,
      images: this.imageVersions()
    }
  }

  captureTail(maxLines: number): string {
    const buf = this.term.buffer.active
    const total = buf.baseY + this.term.rows
    const start = Math.max(0, total - Math.max(1, maxLines))
    const lines: string[] = []
    for (let y = start; y < total; y++) {
      lines.push(buf.getLine(y)?.translateToString(true) ?? '')
    }
    return lines.join('\n')
  }

  find(query: string): PaneScreenFind | null {
    const needle = query.trim().toLowerCase()
    if (!needle) return null
    const buf = this.term.buffer.active
    const alt = buf.type === 'alternate'
    const history = alt ? 0 : buf.baseY
    const total = (alt ? 0 : buf.baseY) + this.term.rows
    const matches: PaneScreenMatch[] = []
    for (let i = 0; i < total && matches.length < FIND_MATCH_LIMIT; i++) {
      const text = buf.getLine(i)?.translateToString(true) ?? ''
      const lower = text.toLowerCase()
      let from = 0
      while (matches.length < FIND_MATCH_LIMIT) {
        const idx = lower.indexOf(needle, from)
        if (idx === -1) break
        matches.push({ line: i, col: idx, len: needle.length })
        from = idx + needle.length
      }
    }
    return { matches, history, rows: this.term.rows }
  }

  dispose(): void {
    this.term.dispose()
  }
}
