import { BrowserWindow, nativeImage, type NativeImage } from 'electron'

export type UsageTone = 'room' | 'fast' | 'calm'

export interface UsageRowSpec {
  iconUrl: string | null
  name: string
  handle: string
  verdict: string
  tone: UsageTone
  usedPct: number | null
  markPct: number | null
  sub: string
  big?: boolean
}

const WIDTH_PT = 330
const ROW_PT = 48
const BIG_ROW_PT = 54
const ZOOM = 2
const RENDER_TIMEOUT_MS = 4000

let win: BrowserWindow | null = null
let disposeTimer: ReturnType<typeof setTimeout> | null = null
let cacheKey = ''
let cache: NativeImage[] = []
let pendingKey = ''

function scheduleDispose(): void {
  if (disposeTimer) clearTimeout(disposeTimer)
  disposeTimer = setTimeout(() => {
    disposeTimer = null
    if (!pendingKey) disposeUsageRenderWindow()
  }, 10_000)
}

function renderWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) return win
  win = new BrowserWindow({
    width: WIDTH_PT * ZOOM,
    height: 400,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    skipTaskbar: true,
    focusable: false,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('closed', () => {
    win = null
  })
  return win
}

export function disposeUsageRenderWindow(): void {
  if (disposeTimer) {
    clearTimeout(disposeTimer)
    disposeTimer = null
  }
  if (win && !win.isDestroyed()) win.destroy()
  win = null
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const rowHeight = (r: UsageRowSpec): number => (r.big ? BIG_ROW_PT : ROW_PT)

function pageHtml(rows: UsageRowSpec[], dark: boolean): string {
  const ink = dark ? 'rgba(255,255,255,.92)' : 'rgba(0,0,0,.86)'
  const mute = dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.5)'
  const track = dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.11)'
  const tone: Record<UsageTone, string> = dark
    ? { room: '#4cc38a', fast: '#ff6b5e', calm: 'rgba(255,255,255,.55)' }
    : { room: '#1a7842', fast: '#c0352b', calm: 'rgba(0,0,0,.45)' }
  const mark = dark ? '#fff' : '#1c1a18'
  const halo = dark ? 'rgba(30,30,30,.9)' : 'rgba(255,255,255,.95)'
  const row = (r: UsageRowSpec): string => {
    const color = tone[r.tone]
    const barH = r.big ? 9 : 6
    const fill = r.usedPct === null ? '' : `<i class="f" style="width:${Math.max(r.usedPct, 1.5)}%;background:${color}"></i>`
    const marker = r.markPct === null ? '' : `<i class="m" style="left:${r.markPct}%"></i>`
    return `<div class="r" style="height:${rowHeight(r)}px">
<div class="top">${r.iconUrl ? `<img src="${r.iconUrl}">` : ''}<span class="n${r.big ? ' big' : ''}">${esc(r.name)}${r.handle ? ` <span class="h">(${esc(r.handle)})</span>` : ''}</span><b style="color:${color}">${esc(r.verdict)}</b></div>
<div class="bot"${r.iconUrl ? ' style="margin-left:22px"' : ''}><span class="t" style="height:${barH}px">${fill}${marker}</span><span class="s">${esc(r.sub)}</span></div></div>`
  }
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;font:12.5px -apple-system,BlinkMacSystemFont,sans-serif;color:${ink};-webkit-font-smoothing:antialiased}
.r{box-sizing:border-box;width:${WIDTH_PT}px;padding:4px 2px 0;overflow:hidden}
.top{display:flex;align-items:center;gap:6px;height:17px}.top img{width:16px;height:16px}
.n{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.n.big{font-weight:600;font-size:13px}.h{color:${mute}}
b{font-weight:600;font-size:11.5px;white-space:nowrap}
.t{position:relative;display:block;margin-top:5px;border-radius:5px;background:${track}}
.t i{position:absolute;top:0;bottom:0}.f{left:0;border-radius:5px}
.m{width:2.5px;margin-left:-1.25px;top:-3px!important;bottom:-3px!important;background:${mark};border-radius:1px;box-shadow:0 0 0 1.5px ${halo}}
.s{display:block;margin-top:3px;font-size:10.5px;color:${mute};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style><body>${rows.map(row).join('')}</body>`
}

async function render(rows: UsageRowSpec[], dark: boolean): Promise<NativeImage[] | null> {
  const w = renderWindow()
  const total = rows.reduce((s, r) => s + rowHeight(r), 0)
  w.setContentSize(WIDTH_PT * ZOOM, total * ZOOM)
  w.webContents.setZoomFactor(ZOOM)
  await Promise.race([
    w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageHtml(rows, dark))}`),
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), RENDER_TIMEOUT_MS))
  ])
  w.webContents.setZoomFactor(ZOOM)
  await new Promise((r) => setTimeout(r, 120))
  if (w.isDestroyed()) return null
  const shot = await w.webContents.capturePage()
  if (shot.isEmpty()) return null
  const px = shot.getSize().width / WIDTH_PT
  let y = 0
  return rows.map((r) => {
    const h = rowHeight(r)
    const piece = shot.crop({ x: 0, y: Math.round(y * px), width: Math.round(WIDTH_PT * px), height: Math.round(h * px) })
    y += h
    return nativeImage.createFromBuffer(piece.toPNG(), { scaleFactor: px })
  })
}

export function usageRowPictures(rows: UsageRowSpec[], dark: boolean, onReady: () => void): NativeImage[] | null {
  const key = JSON.stringify([rows, dark])
  if (key === cacheKey && cache.length === rows.length) return cache
  if (pendingKey !== key) {
    pendingKey = key
    render(rows, dark)
      .then((images) => {
        if (pendingKey !== key) return
        pendingKey = ''
        if (!images) return
        cacheKey = key
        cache = images
        scheduleDispose()
        onReady()
      })
      .catch(() => {
        if (pendingKey === key) pendingKey = ''
        scheduleDispose()
      })
  }
  return cache.length === rows.length ? cache : null
}
