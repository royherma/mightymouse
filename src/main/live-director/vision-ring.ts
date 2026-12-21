import { execFile } from 'child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { BrowserWindow, nativeImage, screen } from 'electron'
import { CONFIG } from '../../shared/config'
import type { LiveDirectorFrame } from '../../shared/live-director'
import { PATHS } from '../store/paths'
import { context } from '../platform'

function friendlyAppFromBundle(bundleId: string): string {
  if (!bundleId) return 'Desktop'
  const last = bundleId.split('.').pop() || bundleId
  return last.charAt(0).toUpperCase() + last.slice(1)
}

const POLL_INTERVAL_MS = 1500
const DIFF_THRESHOLD_PCT = 3.0
const THUMB_W = 48
const THUMB_H = 27
const MAX_RING_FRAMES = 8
const FRAME_MAX_AGE_MS = 45_000
const CAPTURE_MAX_WIDTH = 1280
const FOVEATED_PRIMARY_W = 960
const FOVEATED_SIDE_W = 320
const SECONDARY_COOLDOWN_MS = 15_000
const JPEG_QUALITY = 78

const PRIVATE_BUNDLE_PATTERNS = [
  '1password',
  'bitwarden',
  'keychainaccess',
  'lastpass',
  'dashlane',
  'keepassxc',
  'passwords'
]

function isPrivateBundle(bundleId: string): boolean {
  const low = bundleId.toLowerCase()
  return PRIVATE_BUNDLE_PATTERNS.some((p) => low.includes(p))
}

interface RingEntry {
  frame: LiveDirectorFrame
  luma: Uint8Array
}

function captureDisplayRectJpeg(
  outPath: string,
  bounds: { x: number; y: number; width: number; height: number }
): Promise<boolean> {
  return new Promise((resolve) => {
    const rect = `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`
    const args = ['-x', '-t', 'jpg', '-R', rect, outPath]
    execFile(CONFIG.SCREENCAPTURE_PATH, args, { timeout: 4000 }, (err) => {
      resolve(!err && existsSync(outPath))
    })
  })
}

function toGrayscaleLuma(
  img: Electron.NativeImage,
  maskRect?: { relX: number; relY: number; relW: number; relH: number }
): Uint8Array {
  const thumb = img.resize({ width: THUMB_W, height: THUMB_H, quality: 'good' })
  const bitmap = thumb.toBitmap()
  const out = new Uint8Array(THUMB_W * THUMB_H)
  for (let y = 0; y < THUMB_H; y++) {
    for (let x = 0; x < THUMB_W; x++) {
      const i = y * THUMB_W + x
      if (
        maskRect &&
        x >= maskRect.relX * THUMB_W &&
        x <= (maskRect.relX + maskRect.relW) * THUMB_W &&
        y >= maskRect.relY * THUMB_H &&
        y <= (maskRect.relY + maskRect.relH) * THUMB_H
      ) {
        out[i] = 0
        continue
      }
      const p = i * 4
      if (p + 2 < bitmap.length) {
        // Electron nativeImage.toBitmap() is BGRA on macOS.
        out[i] = Math.round(bitmap[p + 2] * 0.299 + bitmap[p + 1] * 0.587 + bitmap[p] * 0.114)
      }
    }
  }
  return out
}

function computeDeltaPct(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length)
  if (len === 0) return 100
  let changed = 0
  for (let i = 0; i < len; i++) {
    if (Math.abs(a[i] - b[i]) > 14) changed++
  }
  return Math.round((changed / len) * 1000) / 10
}

function drawCursorRing(buf: Buffer, outW: number, outH: number, relX: number, relY: number): void {
  const cx = Math.max(0, Math.min(outW - 1, Math.round(relX * outW)))
  const cy = Math.max(0, Math.min(outH - 1, Math.round(relY * outH)))
  const outerR = 14
  const innerR = 10

  for (let dy = -outerR; dy <= outerR; dy++) {
    const py = cy + dy
    if (py < 0 || py >= outH) continue
    for (let dx = -outerR; dx <= outerR; dx++) {
      const px = cx + dx
      if (px < 0 || px >= outW) continue
      const dist = Math.hypot(dx, dy)
      const onRing = dist >= innerR && dist <= outerR
      const onCenter = dist <= 2.5
      if (!onRing && !onCenter) continue
      const idx = (py * outW + px) * 4
      buf[idx] = 58
      buf[idx + 1] = 68
      buf[idx + 2] = 255
      buf[idx + 3] = 255
    }
  }
}

function resizeWithCursorMarker(
  img: Electron.NativeImage,
  relX: number,
  relY: number,
  secondaryImg?: Electron.NativeImage | null
): Buffer {
  const size = img.getSize()
  if (!secondaryImg || secondaryImg.isEmpty()) {
    const scale = size.width > CAPTURE_MAX_WIDTH ? CAPTURE_MAX_WIDTH / size.width : 1
    const outW = Math.max(1, Math.round(size.width * scale))
    const outH = Math.max(1, Math.round(size.height * scale))
    const resized = scale < 1 ? img.resize({ width: outW, height: outH, quality: 'good' }) : img
    const buf = Buffer.from(resized.toBitmap())
    drawCursorRing(buf, outW, outH, relX, relY)
    return nativeImage.createFromBitmap(buf, { width: outW, height: outH }).toJPEG(JPEG_QUALITY)
  }

  // Foveated 1-image stitch: 75% crisp active monitor + 2px cyan divider + 25% secondary monitor.
  const priW = Math.min(FOVEATED_PRIMARY_W, size.width)
  const priH = Math.max(1, Math.round((size.height / Math.max(1, size.width)) * priW))
  const priResized = img.resize({ width: priW, height: priH, quality: 'good' })
  const priBuf = Buffer.from(priResized.toBitmap())
  drawCursorRing(priBuf, priW, priH, relX, relY)

  const secSize = secondaryImg.getSize()
  const secW = FOVEATED_SIDE_W
  const secH = Math.min(priH, Math.max(1, Math.round((secSize.height / Math.max(1, secSize.width)) * secW)))
  const secBuf = secondaryImg.resize({ width: secW, height: secH, quality: 'good' }).toBitmap()

  const divider = 2
  const totalW = priW + divider + secW
  const totalH = priH
  const out = Buffer.alloc(totalW * totalH * 4, 18)

  for (let y = 0; y < totalH; y++) {
    priBuf.copy(out, y * totalW * 4, y * priW * 4, (y + 1) * priW * 4)
    for (let dx = 0; dx < divider; dx++) {
      const dIdx = (y * totalW + priW + dx) * 4
      out[dIdx] = 248
      out[dIdx + 1] = 189
      out[dIdx + 2] = 56
      out[dIdx + 3] = 255
    }
    if (y < secH) {
      secBuf.copy(out, (y * totalW + priW + divider) * 4, y * secW * 4, (y + 1) * secW * 4)
    }
  }

  return nativeImage.createFromBitmap(out, { width: totalW, height: totalH }).toJPEG(JPEG_QUALITY)
}

export class VisionRing {
  private entries: RingEntry[] = []
  private timer: NodeJS.Timeout | null = null
  private capturing = false
  private lastLuma: Uint8Array | null = null
  private lastDeltaPct = 0
  private savedCount = 0
  private skippedCount = 0
  private cachedSecondary: {
    displayId: number
    ts: number
    img: Electron.NativeImage
    thumbPath: string
  } | null = null
  private onFrame?: (
    frame: LiveDirectorFrame,
    stats: { lastDeltaPct: number; saved: number; skipped: number }
  ) => void

  constructor(
    onFrame?: (
      frame: LiveDirectorFrame,
      stats: { lastDeltaPct: number; saved: number; skipped: number }
    ) => void
  ) {
    this.onFrame = onFrame
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      void this.capture('diff', false)
    }, POLL_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  clear(): void {
    this.stop()
    for (const e of this.entries) this.safeUnlink(e.frame.path)
    this.entries = []
    this.lastLuma = null
    this.lastDeltaPct = 0
    this.savedCount = 0
    this.skippedCount = 0
  }

  getStats(): { lastDeltaPct: number; saved: number; skipped: number } {
    return { lastDeltaPct: this.lastDeltaPct, saved: this.savedCount, skipped: this.skippedCount }
  }

  getRecentFrames(): LiveDirectorFrame[] {
    this.pruneOld()
    return this.entries.map((e) => e.frame)
  }

  async captureNow(reason: 'speech-start' | 'speech-end' | 'manual'): Promise<LiveDirectorFrame | null> {
    return this.capture(reason, true)
  }

  takeFramesForTurn(maxFrames = 2): LiveDirectorFrame[] {
    this.pruneOld()
    if (this.entries.length === 0) return []
    const recent = this.entries.slice(-maxFrames).map((e) => e.frame)
    return recent
  }

  private async capture(
    reason: LiveDirectorFrame['reason'],
    force: boolean
  ): Promise<LiveDirectorFrame | null> {
    if (this.capturing) return null
    const bundle = context.currentForeignFrontmostBundleId()
    if (isPrivateBundle(bundle)) {
      this.skippedCount++
      return null
    }
    this.capturing = true
    const dir = join(PATHS.TMP, 'live-director-frames')
    const rawPath = join(dir, `raw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.jpg`)
    const secPath = join(dir, `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.jpg`)
    try {
      mkdirSync(dir, { recursive: true })
      const cursor = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(cursor)
      const otherDisplay = screen.getAllDisplays().find((d) => d.id !== display.id)

      const ok = await captureDisplayRectJpeg(rawPath, display.bounds)
      if (!ok) return null

      const img = nativeImage.createFromPath(rawPath)
      this.safeUnlink(rawPath)
      if (img.isEmpty()) return null

      // Mask out our own Live Director window from pixel-diff so chat updates never count as screen changes.
      let maskRect: { relX: number; relY: number; relW: number; relH: number } | undefined
      const ownWin = BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.webContents.getURL().includes('window=live-director')
      )
      if (ownWin && ownWin.isVisible()) {
        const wb = ownWin.getBounds()
        maskRect = {
          relX: (wb.x - display.bounds.x) / Math.max(1, display.bounds.width),
          relY: (wb.y - display.bounds.y) / Math.max(1, display.bounds.height),
          relW: wb.width / Math.max(1, display.bounds.width),
          relH: wb.height / Math.max(1, display.bounds.height)
        }
      }

      const luma = toGrayscaleLuma(img, maskRect)
      const deltaPct = this.lastLuma ? computeDeltaPct(this.lastLuma, luma) : 100
      this.lastDeltaPct = deltaPct

      if (!force && deltaPct < DIFF_THRESHOLD_PCT) {
        this.skippedCount++
        return null
      }

      let secondaryImg: Electron.NativeImage | null = null
      let secondaryThumbPath: string | undefined
      if (otherDisplay) {
        const now = Date.now()
        if (
          this.cachedSecondary &&
          this.cachedSecondary.displayId === otherDisplay.id &&
          now - this.cachedSecondary.ts < SECONDARY_COOLDOWN_MS &&
          existsSync(this.cachedSecondary.thumbPath)
        ) {
          secondaryImg = this.cachedSecondary.img
          secondaryThumbPath = this.cachedSecondary.thumbPath
        } else {
          const secOk = await captureDisplayRectJpeg(secPath, otherDisplay.bounds)
          if (secOk) {
            const loaded = nativeImage.createFromPath(secPath)
            this.safeUnlink(secPath)
            if (!loaded.isEmpty()) {
              secondaryImg = loaded
              const secThumb = join(dir, `sec-thumb-${otherDisplay.id}.jpg`)
              const sSz = loaded.getSize()
              const tw = Math.min(480, sSz.width)
              const th = Math.max(1, Math.round((sSz.height / Math.max(1, sSz.width)) * tw))
              writeFileSync(secThumb, loaded.resize({ width: tw, height: th, quality: 'good' }).toJPEG(72))
              secondaryThumbPath = secThumb
              this.cachedSecondary = { displayId: otherDisplay.id, ts: now, img: loaded, thumbPath: secThumb }
            }
          }
        }
      }

      const relX = Math.max(0, Math.min(1, (cursor.x - display.bounds.x) / Math.max(1, display.bounds.width)))
      const relY = Math.max(0, Math.min(1, (cursor.y - display.bounds.y) / Math.max(1, display.bounds.height)))
      const stamped = resizeWithCursorMarker(img, relX, relY, secondaryImg)
      const id = `frame-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const finalPath = join(dir, `${id}.jpg`)
      writeFileSync(finalPath, stamped)

      // Clean, un-stitched primary thumbnail for delightful UI hover-peek.
      const priThumbPath = join(dir, `pri-thumb-${display.id}.jpg`)
      const pSz = img.getSize()
      const ptw = Math.min(640, pSz.width)
      const pth = Math.max(1, Math.round((pSz.height / Math.max(1, pSz.width)) * ptw))
      const priPreviewBuf = Buffer.from(img.resize({ width: ptw, height: pth, quality: 'good' }).toBitmap())
      drawCursorRing(priPreviewBuf, ptw, pth, relX, relY)
      writeFileSync(priThumbPath, nativeImage.createFromBitmap(priPreviewBuf, { width: ptw, height: pth }).toJPEG(76))

      const frame: LiveDirectorFrame = {
        id,
        path: finalPath,
        primaryThumbPath: priThumbPath,
        secondaryThumbPath,
        ts: Date.now(),
        reason,
        deltaPct,
        cursorX: Math.round(cursor.x - display.bounds.x),
        cursorY: Math.round(cursor.y - display.bounds.y),
        displayX: display.bounds.x,
        displayY: display.bounds.y,
        displayW: display.bounds.width,
        displayH: display.bounds.height,
        displayCount: otherDisplay ? 2 : 1,
        appName: friendlyAppFromBundle(context.currentForeignFrontmostBundleId())
      }

      this.lastLuma = luma
      this.savedCount++
      this.entries.push({ frame, luma })
      while (this.entries.length > MAX_RING_FRAMES) {
        const evicted = this.entries.shift()
        if (evicted) this.safeUnlink(evicted.frame.path)
      }
      this.pruneOld()
      this.onFrame?.(frame, this.getStats())
      return frame
    } catch {
      this.safeUnlink(rawPath)
      return null
    } finally {
      this.capturing = false
    }
  }

  private pruneOld(): void {
    const cutoff = Date.now() - FRAME_MAX_AGE_MS
    while (this.entries.length > 1 && this.entries[0].frame.ts < cutoff) {
      const evicted = this.entries.shift()
      if (evicted) this.safeUnlink(evicted.frame.path)
    }
  }

  private safeUnlink(p: string): void {
    try {
      if (existsSync(p)) rmSync(p, { force: true })
    } catch {
      /* best effort */
    }
  }
}
