import { deflateSync } from 'zlib'
import {
  nativeImage,
  nativeTheme,
  systemPreferences,
  type MenuItemConstructorOptions,
  type NativeImage
} from 'electron'
import { DARK_THEME_TOKENS, THEME_TOKENS } from '../shared/config/theme-tokens'
import type { HideoutPlanProvider, HideoutPlanUsage, HideoutPlanWindow } from '../shared/hideout'
import { PLAN_LOGINS } from '../shared/plan-logins'
import type { UsageRowSpec, UsageTone } from './tray-usage-render'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const WINDOW_MS: Record<HideoutPlanWindow['name'], number> = {
  five_hour: 5 * HOUR_MS,
  week: 7 * DAY_MS
}
const PACE_BAND = 8
const SCALE = 2
const TILE_PT = 16
const GAP_PT = 6
const BAR_WIDTH_PT = 52
const ROW_HEIGHT_PT = 22
const SINGLE_HEIGHT_PT = 10
const SUPERSAMPLE = 4

type PaceTone = 'behind' | 'on_pace' | 'ahead' | 'maxed'
type Rgba = [number, number, number, number]
type Point = [number, number]

interface PaceMetrics {
  usedPct: number
  pacePct: number
  tone: PaceTone
  badge: string
  resetIn: string
  resetAt: string
}

// themeSource is forced to 'dark' by the Mighty window; menus still follow the system look
function menuIsDark(): boolean {
  if (process.platform !== 'darwin' || !systemPreferences?.getUserDefault) return nativeTheme.shouldUseDarkColors
  return systemPreferences.getUserDefault('AppleInterfaceStyle', 'string') === 'Dark'
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 4, 'ascii')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

function encodePng(width: number, height: number, pixels: Uint8Array): Buffer {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function parseRgba(token: string): Rgba {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(token)
  if (!m) return [128, 128, 128, 255]
  return [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Math.round((m[4] === undefined ? 1 : Number(m[4])) * 255)
  ]
}

function tokenColor(key: keyof typeof THEME_TOKENS, dark: boolean): Rgba {
  const raw = (dark ? DARK_THEME_TOKENS[key] : undefined) ?? THEME_TOKENS[key]
  return parseRgba(raw)
}

function mixColor(a: Rgba, b: Rgba, t: number): Rgba {
  const u = Math.max(0, Math.min(1, t))
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u),
    Math.round(a[3] + (b[3] - a[3]) * u)
  ]
}

function blendPixel(
  buf: Uint8Array,
  width: number,
  x: number,
  y: number,
  color: Rgba,
  coverage = 1
): void {
  const a = (color[3] / 255) * coverage
  if (a <= 0) return
  const idx = (y * width + x) * 4
  const dstA = buf[idx + 3] / 255
  const outA = a + dstA * (1 - a)
  if (outA <= 0) return
  buf[idx] = Math.round((color[0] * a + buf[idx] * dstA * (1 - a)) / outA)
  buf[idx + 1] = Math.round((color[1] * a + buf[idx + 1] * dstA * (1 - a)) / outA)
  buf[idx + 2] = Math.round((color[2] * a + buf[idx + 2] * dstA * (1 - a)) / outA)
  buf[idx + 3] = Math.round(outA * 255)
}

function roundedRectSdf(
  px: number,
  py: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number
): number {
  const cx = x0 + w / 2
  const cy = y0 + h / 2
  const qx = Math.abs(px - cx) - (w / 2 - r)
  const qy = Math.abs(py - cy) - (h / 2 - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

function drawRoundedRect(
  buf: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  color: Rgba
): void {
  if (w <= 0 || h <= 0) return
  const height = buf.length / (width * 4)
  const minX = Math.max(0, Math.floor(x0) - 1)
  const maxX = Math.min(width - 1, Math.ceil(x0 + w) + 1)
  const minY = Math.max(0, Math.floor(y0) - 1)
  const maxY = Math.min(height - 1, Math.ceil(y0 + h) + 1)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = roundedRectSdf(x + 0.5, y + 0.5, x0, y0, w, h, Math.min(r, w / 2, h / 2))
      const cov = Math.max(0, Math.min(1, 0.5 - dist))
      if (cov > 0) blendPixel(buf, width, x, y, color, cov)
    }
  }
}

function drawRoundedBorder(
  buf: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  thickness: number,
  color: Rgba
): void {
  const height = buf.length / (width * 4)
  const minX = Math.max(0, Math.floor(x0) - 1)
  const maxX = Math.min(width - 1, Math.ceil(x0 + w) + 1)
  const minY = Math.max(0, Math.floor(y0) - 1)
  const maxY = Math.min(height - 1, Math.ceil(y0 + h) + 1)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = roundedRectSdf(x + 0.5, y + 0.5, x0, y0, w, h, r)
      const outer = Math.max(0, Math.min(1, 0.5 - d))
      const inner = Math.max(0, Math.min(1, 0.5 - (d + thickness)))
      const cov = Math.max(0, outer - inner)
      if (cov > 0) blendPixel(buf, width, x, y, color, cov)
    }
  }
}

function pointInPoly(px: number, py: number, poly: readonly Point[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax
  const vy = by - ay
  const len2 = vx * vx + vy * vy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2))
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t))
}

const CLAUDE_SLASH: readonly Point[] = [
  [32.73, 0],
  [25.77, 0],
  [38.4, 32],
  [45.36, 32]
]
const CLAUDE_A_OUTER: readonly Point[] = [
  [13.27, 0],
  [0, 32],
  [7.1, 32],
  [9.81, 24.96],
  [23.7, 24.96],
  [25.62, 32],
  [32.72, 32],
  [19.45, 0]
]
const CLAUDE_A_HOLE: readonly Point[] = [
  [12.09, 19.04],
  [16.63, 7.27],
  [21.17, 19.04]
]

function inClaudeMark(nx: number, ny: number): boolean {
  const vx = nx * 46
  const vy = (ny - 0.15) * (32 / 0.7)
  if (vy < 0 || vy > 32) return false
  if (pointInPoly(vx, vy, CLAUDE_SLASH)) return true
  return pointInPoly(vx, vy, CLAUDE_A_OUTER) && !pointInPoly(vx, vy, CLAUDE_A_HOLE)
}

function inGeminiMark(nx: number, ny: number): boolean {
  const x = Math.abs(nx - 0.5) * 1.82
  const y = Math.abs(ny - 0.5) * 1.82
  return Math.pow(x, 0.58) + Math.pow(y, 0.58) <= 0.98
}

function inGrokMark(nx: number, ny: number): boolean {
  const px = (nx - 0.5) * 2
  const py = (ny - 0.5) * 2
  return segDist(px, py, -0.62, -0.66, 0.62, 0.66) <= 0.16 || segDist(px, py, 0.62, -0.66, -0.62, 0.66) <= 0.16
}

function inOpenAIMark(nx: number, ny: number): boolean {
  const px = (nx - 0.5) * 2
  const py = (ny - 0.5) * 2
  const stroke = 0.068
  const rInner = 0.27
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 - Math.PI / 6
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    const lx = px * ca + py * sa
    const ly = -px * sa + py * ca
    const x1 = rInner * 0.866
    const y1 = -rInner * 0.5
    const x2 = x1
    const y2 = 0.52
    const cx = -0.02
    const cy = 0.52
    const arcR = x1 - cx
    if (segDist(lx, ly, x1, y1, x2, y2) <= stroke) return true
    const ad = Math.hypot(lx - cx, ly - cy)
    if (ly >= cy && Math.abs(ad - arcR) <= stroke) return true
    const x3 = cx - arcR
    const y3 = cy
    const x4 = x3 + 0.24
    const y4 = y3 - 0.14
    if (segDist(lx, ly, x3, y3, x4, y4) <= stroke) return true
  }
  return false
}

function drawProviderTile(
  buf: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  size: number,
  provider: HideoutPlanProvider,
  dark: boolean
): void {
  const onSurface = tokenColor('onSurface', dark)
  const tileBg: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 28 : 16]
  const tileBorder: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 44 : 28]
  const radius = Math.round(size * 0.28)
  drawRoundedRect(buf, width, x0, y0, size, size, radius, tileBg)
  drawRoundedBorder(buf, width, x0, y0, size, size, radius, 1, tileBorder)

  const pad = Math.round(size * 0.17)
  const gx0 = x0 + pad
  const gy0 = y0 + pad
  const gs = size - pad * 2

  const claudeColor = tokenColor(dark ? 'accentBrand' : 'accent', dark)
  const openAiColor: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 245 : 230]
  const geminiA = tokenColor('blue', dark)
  const geminiB = tokenColor('violet', dark)

  const samples = SUPERSAMPLE * SUPERSAMPLE
  for (let y = gy0; y < gy0 + gs; y++) {
    for (let x = gx0; x < gx0 + gs; x++) {
      let hits = 0
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const nx = (x - gx0 + (sx + 0.5) / SUPERSAMPLE) / gs
          const ny = (y - gy0 + (sy + 0.5) / SUPERSAMPLE) / gs
          const hit =
            provider === 'claude'
              ? inClaudeMark(nx, ny)
              : provider === 'antigravity'
                ? inGeminiMark(nx, ny)
                : provider === 'grok'
                  ? inGrokMark(nx, ny)
                  : inOpenAIMark(nx, ny)
          if (hit) hits++
        }
      }
      if (hits === 0) continue
      const cov = hits / samples
      const color =
        provider === 'claude'
          ? claudeColor
          : provider === 'antigravity'
            ? mixColor(geminiA, geminiB, ((x - gx0) / gs + (y - gy0) / gs) / 2)
            : openAiColor
      blendPixel(buf, width, x, y, color, cov)
    }
  }
}

function renderProviderIcon(provider: HideoutPlanProvider): NativeImage {
  const dark = menuIsDark()
  const size = TILE_PT * SCALE
  const pixels = new Uint8Array(size * size * 4)
  drawProviderTile(pixels, size, 0, 0, size, provider, dark)
  return nativeImage.createFromBuffer(encodePng(size, size, pixels), { scaleFactor: SCALE })
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)))
}

const RESETTING = 'resetting'

function formatResetIn(resetsAt: number, now: number): string {
  const left = resetsAt - now
  if (left <= 0) return RESETTING
  const mins = Math.round(left / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) {
    const remM = mins % 60
    return remM >= 15 ? `${hours}h ${remM}m` : `${hours}h`
  }
  const days = Math.floor(hours / 24)
  const remH = hours % 24
  return remH ? `${days}d ${remH}h` : `${days}d`
}

function formatResetAt(resetsAt: number, now: number): string {
  const d = new Date(resetsAt)
  const time = d.toLocaleTimeString([], {
    hour: 'numeric',
    minute: d.getMinutes() ? '2-digit' : undefined
  })
  return resetsAt - now < DAY_MS
    ? time
    : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}

const resetText = (m: PaceMetrics): string => (m.resetIn === RESETTING ? RESETTING : `resets in ${m.resetIn}`)

function computePace(w: HideoutPlanWindow, now: number): PaceMetrics {
  const duration = WINDOW_MS[w.name]
  const remaining = Math.max(0, w.resetsAt - now)
  const elapsed = Math.max(0, Math.min(duration, duration - remaining))
  const usedPct = w.resetsAt <= now ? 0 : clampPct(w.usedPct)
  const pacePct = w.resetsAt <= now ? 0 : clampPct((elapsed / duration) * 100)
  const delta = usedPct - pacePct
  let tone: PaceTone = 'on_pace'
  let badge = 'On pace'
  if (usedPct >= PLAN_LOGINS.FULL_PCT && w.resetsAt > now) {
    tone = 'maxed'
    badge = 'Maxed'
  } else if (delta <= -PACE_BAND) {
    tone = 'behind'
    badge = `${Math.abs(delta)}% under`
  } else if (delta >= PACE_BAND) {
    tone = 'ahead'
    badge = `${delta}% ahead`
  }
  return {
    usedPct,
    pacePct,
    tone,
    badge,
    resetIn: formatResetIn(w.resetsAt, now),
    resetAt: formatResetAt(w.resetsAt, now)
  }
}

function barFillColor(m: PaceMetrics, dark: boolean): Rgba {
  if (m.tone === 'maxed') return tokenColor('red', dark)
  if (m.usedPct >= PLAN_LOGINS.WARN_PCT) return tokenColor('amber', dark)
  return tokenColor(m.tone === 'behind' ? 'cyan' : 'green', dark)
}

function drawMeterRow(
  buf: Uint8Array,
  canvasW: number,
  x0: number,
  y0: number,
  barW: number,
  barH: number,
  metrics: PaceMetrics | null,
  dark: boolean
): void {
  const onSurface = tokenColor('onSurface', dark)
  const trackColor: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 48 : 34]
  drawRoundedRect(buf, canvasW, x0, y0, barW, barH, barH / 2, trackColor)
  if (!metrics) return
  if (metrics.pacePct > metrics.usedPct) {
    const gapX = x0 + (barW * metrics.usedPct) / 100
    const gapW = (barW * (metrics.pacePct - metrics.usedPct)) / 100
    const gapColor: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 34 : 24]
    drawRoundedRect(buf, canvasW, gapX, y0, gapW, barH, barH / 2, gapColor)
  }
  if (metrics.usedPct > 0) {
    const fillW = Math.max(barH, (barW * metrics.usedPct) / 100)
    drawRoundedRect(
      buf,
      canvasW,
      x0,
      y0,
      Math.min(barW, fillW),
      barH,
      barH / 2,
      barFillColor(metrics, dark)
    )
  }
  if (metrics.pacePct > 0 && metrics.pacePct < 100) {
    const needleW = 2
    const nx = Math.max(
      x0 + 1,
      Math.min(x0 + barW - needleW - 1, x0 + Math.round((barW * metrics.pacePct) / 100) - 1)
    )
    const haloColor: Rgba = dark ? [0, 0, 0, 110] : [255, 255, 255, 160]
    const needleColor: Rgba = dark ? [255, 255, 255, 240] : [28, 26, 24, 225]
    for (let y = Math.max(0, y0 - 1); y < y0 + barH + 1; y++) {
      if (nx - 1 >= x0) blendPixel(buf, canvasW, nx - 1, y, haloColor)
      if (nx + needleW < x0 + barW) blendPixel(buf, canvasW, nx + needleW, y, haloColor)
      for (let x = nx; x < nx + needleW; x++) blendPixel(buf, canvasW, x, y, needleColor)
    }
  }
}

function drawGauge(
  buf: Uint8Array,
  canvasW: number,
  cx: number,
  cy: number,
  r: number,
  thick: number,
  usedPct: number,
  pacePct: number | null,
  fill: Rgba,
  dark: boolean
): void {
  const onSurface = tokenColor('onSurface', dark)
  const track: Rgba = [onSurface[0], onSurface[1], onSurface[2], dark ? 48 : 34]
  const height = buf.length / (canvasW * 4)
  const half = thick / 2
  const t = Math.max(0, Math.min(1, usedPct / 100))
  const endA = Math.PI * (1 - t)
  const capDist = (px: number, py: number, a: number): number =>
    Math.hypot(px - (cx + r * Math.cos(a)), py - (cy - r * Math.sin(a))) - half
  const minX = Math.max(0, Math.floor(cx - r - half - 1))
  const maxX = Math.min(canvasW - 1, Math.ceil(cx + r + half + 1))
  const minY = Math.max(0, Math.floor(cy - r - half - 1))
  const maxY = Math.min(height - 1, Math.ceil(cy + half + 1))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const ringD = Math.abs(Math.hypot(px - cx, py - cy) - r) - half
      const upper = py <= cy
      const trackD = Math.min(upper ? ringD : Infinity, capDist(px, py, 0), capDist(px, py, Math.PI))
      const trackCov = Math.max(0, Math.min(1, 0.5 - trackD))
      if (trackCov > 0) blendPixel(buf, canvasW, x, y, track, trackCov)
      if (t <= 0) continue
      const a = Math.atan2(cy - py, px - cx)
      const inArc = upper && a >= endA - 1e-6
      const fillD = Math.min(inArc ? ringD : Infinity, capDist(px, py, Math.PI), capDist(px, py, endA))
      const fillCov = Math.max(0, Math.min(1, 0.5 - fillD))
      if (fillCov > 0) blendPixel(buf, canvasW, x, y, fill, fillCov)
    }
  }
  if (pacePct === null || pacePct <= 0 || pacePct >= 100) return
  const pa = Math.PI * (1 - pacePct / 100)
  const reach = half + 2 + thick * 0.25
  const stroke = Math.max(1.6, thick * 0.22)
  const ax = cx + (r - reach) * Math.cos(pa)
  const ay = cy - (r - reach) * Math.sin(pa)
  const bx = cx + (r + reach) * Math.cos(pa)
  const by = cy - (r + reach) * Math.sin(pa)
  const halo: Rgba = dark ? [0, 0, 0, 110] : [255, 255, 255, 170]
  const needle: Rgba = dark ? [255, 255, 255, 240] : [28, 26, 24, 225]
  for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 5)); y <= Math.min(height - 1, Math.ceil(Math.max(ay, by) + 5)); y++) {
    for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 5)); x <= Math.min(canvasW - 1, Math.ceil(Math.max(ax, bx) + 5)); x++) {
      const d = segDist(x + 0.5, y + 0.5, ax, ay, bx, by)
      const haloCov = Math.max(0, Math.min(1, stroke + 1.4 - d))
      if (haloCov > 0) blendPixel(buf, canvasW, x, y, halo, haloCov)
      const cov = Math.max(0, Math.min(1, stroke - d))
      if (cov > 0) blendPixel(buf, canvasW, x, y, needle, cov)
    }
  }
}

function renderRowIcon(
  provider: HideoutPlanProvider,
  dials: Array<PaceMetrics | null>
): NativeImage {
  const dark = menuIsDark()
  const tilePx = TILE_PT * SCALE
  const gapPx = GAP_PT * SCALE
  const barPx = BAR_WIDTH_PT * SCALE
  const width = tilePx + gapPx + barPx
  const height = ROW_HEIGHT_PT * SCALE
  const pixels = new Uint8Array(width * height * 4)
  drawProviderTile(pixels, width, 0, (height - tilePx) / 2, tilePx, provider, dark)
  const slots = Math.max(1, dials.length)
  const slotW = barPx / slots
  const thick = slots > 1 ? 5 : 6
  const r = Math.min(slotW / 2 - thick, height - thick - 4)
  dials.forEach((m, i) => {
    const cx = tilePx + gapPx + slotW * i + slotW / 2
    drawGauge(pixels, width, cx, height - thick / 2 - 3, r, thick, m?.usedPct ?? 0, m?.pacePct ?? null, m ? verdictColor(m, dark) : [0, 0, 0, 0], dark)
  })
  return nativeImage.createFromBuffer(encodePng(width, height, pixels), { scaleFactor: SCALE })
}

const OVERALL_W_PT = 76
const OVERALL_H_PT = 42

function renderOverallIcon(m: PaceMetrics): NativeImage {
  const dark = menuIsDark()
  const width = OVERALL_W_PT * SCALE
  const height = OVERALL_H_PT * SCALE
  const pixels = new Uint8Array(width * height * 4)
  const thick = 12
  drawGauge(pixels, width, width / 2, height - thick / 2 - 4, width / 2 - thick / 2 - 4, thick, m.usedPct, m.pacePct, verdictColor(m, dark), dark)
  return nativeImage.createFromBuffer(encodePng(width, height, pixels), { scaleFactor: SCALE })
}

function verdictColor(m: PaceMetrics, dark: boolean): Rgba {
  if (m.tone === 'maxed' || m.tone === 'ahead') return tokenColor('red', dark)
  if (m.tone === 'behind') return tokenColor('green', dark)
  const ink = tokenColor('onSurface', dark)
  return [ink[0], ink[1], ink[2], 140]
}

function verdictTone(m: PaceMetrics): UsageTone {
  if (m.tone === 'maxed' || m.tone === 'ahead') return 'fast'
  return m.tone === 'behind' ? 'room' : 'calm'
}

function verdictText(m: PaceMetrics): string {
  const gap = m.pacePct - m.usedPct
  if (m.tone === 'maxed') return `Used up, back in ${m.resetIn}`
  if (m.tone === 'behind') return `Room for ${gap}% more`
  if (m.tone === 'ahead') return `Slow down, ${-gap}% too fast`
  return 'On track'
}

const isFreeTier = (plan: HideoutPlanUsage): boolean => /free/i.test(plan.tier)

function primaryWindow(plan: HideoutPlanUsage, now: number): HideoutPlanWindow | undefined {
  const timed = plan.windows.filter((w) => w.resetsAt > now)
  const byUse = (a: HideoutPlanWindow, b: HideoutPlanWindow): number => b.usedPct - a.usedPct
  return timed.filter((w) => w.name === 'week').sort(byUse)[0] ?? timed.sort(byUse)[0]
}

function overallPace(plans: HideoutPlanUsage[], now: number): PaceMetrics | null {
  const per = plans
    .filter((p) => !isFreeTier(p))
    .map((p) => primaryWindow(p, now))
    .filter((w): w is HideoutPlanWindow => Boolean(w))
    .map((w) => computePace(w, now))
  if (per.length < 2) return null
  const used = Math.round(per.reduce((s, m) => s + m.usedPct, 0) / per.length)
  const pace = Math.round(per.reduce((s, m) => s + m.pacePct, 0) / per.length)
  const delta = used - pace
  const tone: PaceTone = delta <= -PACE_BAND ? 'behind' : delta >= PACE_BAND ? 'ahead' : 'on_pace'
  return { usedPct: used, pacePct: pace, tone, badge: '', resetIn: '', resetAt: '' }
}

function renderSingleBarIcon(metrics: PaceMetrics | null): NativeImage {
  const dark = menuIsDark()
  const width = BAR_WIDTH_PT * SCALE
  const height = SINGLE_HEIGHT_PT * SCALE
  const pixels = new Uint8Array(width * height * 4)
  drawMeterRow(pixels, width, 0, 4, width, 12, metrics, dark)
  return nativeImage.createFromBuffer(encodePng(width, height, pixels), { scaleFactor: SCALE })
}

function selectSummaryWindows(windows: HideoutPlanWindow[]): HideoutPlanWindow[] {
  if (windows.length <= 2) return windows
  const pick = (name: HideoutPlanWindow['name']): HideoutPlanWindow | undefined =>
    windows.filter((w) => w.name === name).sort((a, b) => b.usedPct - a.usedPct)[0]
  const picked = [pick('five_hour'), pick('week')].filter((w): w is HideoutPlanWindow => Boolean(w))
  return picked.length ? picked : windows.slice(0, 2)
}

function windowNameText(w: HideoutPlanWindow, long: boolean): string {
  const base = w.name === 'five_hour' ? (long ? '5-hour' : '5h') : long ? 'Weekly' : 'wk'
  return w.label ? `${w.label} ${base}` : base
}

function accountTitle(plan: HideoutPlanUsage, showHandle: boolean): string {
  const handle = showHandle && plan.email ? plan.email.split('@')[0] : ''
  const parts = [plan.name, plan.tier].filter(Boolean)
  const base = parts.join(' ')
  return handle ? `${base} (${handle})` : base
}

const PROVIDER_ORDER: readonly HideoutPlanProvider[] = ['claude', 'codex', 'antigravity', 'grok']

export function buildTrayUsageItems(
  plans: HideoutPlanUsage[],
  refreshing: boolean,
  actions: {
    onRefresh: () => void
    onManage: () => void
    pictures?: (rows: UsageRowSpec[], dark: boolean) => NativeImage[] | null
  }
): MenuItemConstructorOptions[] {
  if (!plans.length) return []
  const specs: Array<[MenuItemConstructorOptions, UsageRowSpec]> = []
  const now = Date.now()
  const grouped = new Map<HideoutPlanProvider, HideoutPlanUsage[]>()
  for (const p of plans) {
    const list = grouped.get(p.provider) ?? []
    list.push(p)
    grouped.set(p.provider, list)
  }
  const providerOrder = [
    ...PROVIDER_ORDER.filter((p) => grouped.has(p)),
    ...[...grouped.keys()].filter((p) => !PROVIDER_ORDER.includes(p))
  ]
  const hasMultiAccountProvider = [...grouped.values()].some((list) => list.length > 1)

  const out: MenuItemConstructorOptions[] = []
  for (let g = 0; g < providerOrder.length; g++) {
    const provider = providerOrder[g]
    const list = [...(grouped.get(provider) ?? [])].sort((a, b) => {
      const aHas = a.windows.length > 0 ? 0 : 1
      const bHas = b.windows.length > 0 ? 0 : 1
      if (aHas !== bHas) return aHas - bHas
      return (a.email || a.id).localeCompare(b.email || b.id)
    })
    const showHandle = list.length > 1
    if (g > 0 && hasMultiAccountProvider) out.push({ type: 'separator' })

    for (const plan of list) {
      const title = accountTitle(plan, showHandle)
      const shown = selectSummaryWindows(plan.windows)
      const fiveH = shown.find((w) => w.name === 'five_hour')
      const week = shown.find((w) => w.name === 'week')
      const ordered = [fiveH, week].filter((w): w is HideoutPlanWindow => Boolean(w))
      const summaryWindows = ordered.length ? ordered : shown
      const metrics = summaryWindows.map((w) => computePace(w, now))
      const primary = (week ? computePace(week, now) : metrics[0]) ?? null

      const verdict = !primary
        ? refreshing
          ? 'Checking…'
          : 'Not checked'
        : isFreeTier(plan)
          ? 'Free'
          : verdictText(primary)

      const subParts: string[] = []
      if (primary && isFreeTier(plan)) subParts.push('free plan')
      else if (primary) {
        const extra = summaryWindows.filter((w) => w !== week && week)
        subParts.push(`${primary.usedPct}% used`)
        if (primary.tone !== 'maxed') subParts.push(`should be ${primary.pacePct}% by now`)
        for (const w of extra) subParts.push(`${windowNameText(w, false)} ${computePace(w, now).usedPct}%`)
        subParts.push(resetText(primary))
      }
      if (plan.credits != null) subParts.push(`${plan.credits.toLocaleString()} credits`)

      const detailItems: MenuItemConstructorOptions[] = [
        {
          icon: renderProviderIcon(plan.provider),
          label: [plan.email || plan.name, plan.tier].filter(Boolean).join(' · '),
          enabled: false
        },
        { type: 'separator' },
        ...(plan.windows.length
          ? plan.windows.map((w): MenuItemConstructorOptions => {
              const m = computePace(w, now)
              const left = Math.max(0, PLAN_LOGINS.FULL_PCT - m.usedPct)
              return {
                icon: renderSingleBarIcon(m),
                label: `${windowNameText(w, true)} · ${m.usedPct}% used (${left}% left)`,
                sublabel: `${m.badge} · ${m.resetIn === RESETTING ? RESETTING : `resets in ${m.resetIn} (${m.resetAt})`}`,
                enabled: false
              }
            })
          : [
              {
                label: refreshing ? 'Checking usage…' : 'Usage shows after the next run',
                enabled: false
              }
            ]),
        ...(plan.credits != null
          ? [{ label: `${plan.credits.toLocaleString()} credits left`, enabled: false }]
          : []),
        { type: 'separator' },
        {
          label: refreshing ? 'Refreshing usage…' : 'Refresh usage',
          enabled: !refreshing,
          click: actions.onRefresh
        },
        {
          label: 'Manage accounts…',
          click: actions.onManage
        }
      ]

      const row: MenuItemConstructorOptions = {
        icon: renderRowIcon(plan.provider, metrics.length ? metrics : [null]),
        label: `${title} · ${verdict}`,
        sublabel: subParts.join(' · ') || undefined,
        submenu: detailItems
      }
      const free = isFreeTier(plan)
      specs.push([
        row,
        {
          iconUrl: actions.pictures ? renderProviderIcon(plan.provider).toDataURL() : null,
          name: [plan.name, plan.tier].filter(Boolean).join(' '),
          handle: showHandle && plan.email ? plan.email.split('@')[0] : '',
          verdict,
          tone: primary && !free ? verdictTone(primary) : 'calm',
          usedPct: primary?.usedPct ?? null,
          markPct: primary && !free && primary.tone !== 'maxed' ? primary.pacePct : null,
          sub: subParts.join(' · ')
        }
      ])
      out.push(row)
    }
  }

  const overall = overallPace(plans, now)
  const headerItem: MenuItemConstructorOptions | null = overall
    ? {
        icon: renderOverallIcon(overall),
        label: `All plans: ${verdictText(overall).replace(/^./, (c) => c.toLowerCase())}`,
        sublabel: `${overall.usedPct}% used · should be ${overall.pacePct}% by now`,
        enabled: true
      }
    : null
  if (headerItem && overall) {
    specs.unshift([
      headerItem,
      {
        iconUrl: null,
        name: 'All plans',
        handle: '',
        verdict: verdictText(overall),
        tone: verdictTone(overall),
        usedPct: overall.usedPct,
        markPct: overall.pacePct,
        sub: headerItem.sublabel ?? '',
        big: true
      }
    ])
  }
  const pics = actions.pictures?.(specs.map(([, spec]) => spec), menuIsDark())
  if (pics && pics.length === specs.length) {
    specs.forEach(([item], i) => {
      item.icon = pics[i]
      item.label = ''
      item.sublabel = undefined
    })
  }
  const header: MenuItemConstructorOptions[] = headerItem ? [headerItem, { type: 'separator' }] : []

  return [...header, ...out, { type: 'separator' }]
}
