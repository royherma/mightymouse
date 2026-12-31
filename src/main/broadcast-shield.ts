import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  screen,
  shell,
  type Display
} from 'electron'
import { execFile, spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { unlink } from 'fs/promises'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { CONFIG } from '../shared/config'
import { devLog } from '../shared/env'
import {
  fakeReplacementFor,
  findSensitiveSpans,
  inferSensitiveKind,
  type BroadcastBlurStyle,
  type BroadcastScope,
  type BroadcastScreenConfig,
  type BroadcastScreenInfo,
  type BroadcastScreenMode,
  type BroadcastScreenScope
} from '../shared/broadcast-patterns'
import { ocrRects, type OcrRect } from './capture/ocr'
import { chrome, context, helpers, input } from './platform'

interface BlurBox {
  x: number
  y: number
  w: number
  h: number
  img?: string
  fake?: string
  mono?: boolean
}

type DisplayShieldStatus =
  | { kind: 'active'; count: number }
  | { kind: 'screen-off' }
  | { kind: 'whitelisted'; host: string }
  | { kind: 'sensitive-standby'; contextLabel: string }

interface OverlayEntry {
  displayId: number
  win: BrowserWindow
  pillWin: BrowserWindow
  ready: boolean
  pillReady: boolean
  lastPayload: string
  lastCount: number
  lastTextSig: string
  lastStyle: BroadcastBlurStyle
  lastStatus: DisplayShieldStatus
  lastPillKey?: string
  winVisible?: boolean
}

const PAD_X = 8
const PAD_Y = 4
const MIN_BOX_W = 18
const MIN_BOX_H = 12
const MAX_CHAR_ASPECT = 1.45
const URL_BAR_MAX_Y = 140
const SCAN_PAUSE_MS = 140
const LOG_HEARTBEAT_MS = 5_000
const RECORDER_POLL_MS = 10_000
const RECORDER_PATTERNS = [
  /\/OBS\.app\//i,
  /\/Screen Studio\.app\//i,
  /\/Loom\.app\//i,
  /\/CleanShot X\.app\//i,
  /\/ScreenFlow\.app\//i,
  /\/Ecamm Live\.app\//i
]

const PILL_WIDTH = 248
const PILL_HEIGHT = 34
const PILL_BOTTOM_OFFSET = 16
const PILL_RIGHT_OFFSET = 16
const PILL_TITLE_PREFIX = 'mm-shield-action:'
const ACTIVE_URL_POLL_MS = 2_500
const BROWSER_BUNDLES = new Set([
  'com.google.Chrome',
  'com.apple.Safari',
  'company.thebrowser.Browser',
  'com.brave.Browser'
])
const SENSITIVE_APP_BUNDLES = new Set([
  'com.apple.MobileSMS',
  'net.whatsapp.WhatsApp',
  'com.tinyspeck.slackmacgap',
  'com.apple.mail',
  'com.superhuman.Electron',
  'com.agilebits.onepassword7',
  'com.1password.1password',
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'dev.warp.Warp-Stable',
  'com.todesktop.230313mzl4w4u92',
  'com.microsoft.VSCode',
  'com.apple.Notes'
])
const OBS_FEED_BIN = 'mm-obs-feed'
export const OBS_FEED_PORT = 5218
export const OBS_FEED_URL = `http://mm-obs-feed.localhost:${OBS_FEED_PORT}/`
const OBS_FEED_DELAY_MS = 2_000

const OVERLAY_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    pointer-events: none;
  }
  #layer {
    position: fixed;
    inset: 0;
    pointer-events: none;
  }
  .mm-shield-box {
    position: fixed;
    left: 0;
    top: 0;
    border-radius: 4px;
    overflow: hidden;
    pointer-events: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    padding: 0 5px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .mm-shield-box.soft {
    background: linear-gradient(135deg, rgba(28, 32, 42, 0.95), rgba(18, 21, 28, 0.95));
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  }
  .mm-shield-box.strong {
    background: ${CONFIG.THEME_TOKENS.curtainBlack};
  }
  .mm-shield-box.fake {
    background: #eef0f4;
    color: ${CONFIG.THEME_TOKENS.curtainBlack};
    box-shadow: inset 0 0 0 1px rgba(15, 20, 30, 0.08);
    font-weight: 600;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .mm-shield-box.fake.mono {
    font-weight: 500;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
</style>
</head>
<body>
<div id="layer"></div>
<script>
  let currentStyle = 'soft'
  let currentBoxes = []
  const pool = []
  const render = () => {
    const layer = document.getElementById('layer')
    if (!layer) return
    const style = currentStyle
    const boxes = currentBoxes
    while (pool.length < boxes.length) {
      const el = document.createElement('div')
      el.className = 'mm-shield-box'
      layer.appendChild(el)
      pool.push(el)
    }
    for (let i = 0; i < pool.length; i++) {
      const el = pool[i]
      if (i >= boxes.length) {
        el.style.display = 'none'
        continue
      }
      const b = boxes[i]
      const useFake = style === 'fake' && Boolean(b.fake)
      const cls = useFake
        ? (b.mono ? 'mm-shield-box fake mono' : 'mm-shield-box fake')
        : (style === 'strong' ? 'mm-shield-box strong' : 'mm-shield-box soft')
      if (el.className !== cls) el.className = cls
      el.style.display = 'flex'
      el.style.transform = 'translate3d(' + b.x + 'px,' + b.y + 'px,0)'
      el.style.width = b.w + 'px'
      el.style.height = b.h + 'px'
      if (useFake) {
        const size = Math.max(9, Math.min(Math.round(b.h * 0.64), 14))
        el.style.fontSize = size + 'px'
        if (el.textContent !== b.fake) el.textContent = b.fake
      } else if (el.textContent) {
        el.textContent = ''
      }
    }
  }
  window.__mmSetShieldStyle = (style) => {
    currentStyle = style === 'strong' || style === 'fake' ? style : 'soft'
    render()
  }
  window.__mmSetShieldBoxes = (boxes) => {
    currentBoxes = boxes
    render()
  }
</script>
</body>
</html>`

const PILL_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    user-select: none;
    display: flex;
    align-items: center;
    justify-content: flex-end;
  }
  #pill {
    height: 28px;
    padding: 0 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    color: ${CONFIG.THEME_TOKENS.surfaceSolid};
    background: color-mix(in srgb, ${CONFIG.THEME_TOKENS.curtainBlack} 82%, transparent);
    border: 1px solid color-mix(in srgb, ${CONFIG.THEME_TOKENS.surfaceSolid} 18%, transparent);
    box-shadow: 0 4px 14px color-mix(in srgb, ${CONFIG.THEME_TOKENS.curtainBlack} 28%, transparent);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    box-sizing: border-box;
    transition: background 120ms ease;
  }
  #pill:hover {
    background: color-mix(in srgb, ${CONFIG.THEME_TOKENS.curtainBlack} 72%, transparent);
  }
  #pill.off {
    opacity: 0.8;
  }
  #dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: ${CONFIG.THEME_TOKENS.blue};
    box-shadow: 0 0 8px ${CONFIG.THEME_TOKENS.blue};
    flex-shrink: 0;
  }
  #dot.obs {
    background: ${CONFIG.THEME_TOKENS.green};
    box-shadow: 0 0 8px ${CONFIG.THEME_TOKENS.green};
  }
  #dot.standby,
  #dot.off {
    background: ${CONFIG.THEME_TOKENS.muted};
    box-shadow: none;
  }
  #label {
    white-space: nowrap;
    font-size: 11px;
    letter-spacing: 0.01em;
  }
  svg {
    width: 11px;
    height: 11px;
    stroke: currentColor;
    fill: none;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.78;
    flex-shrink: 0;
  }
</style>
</head>
<body>
<button id="pill" type="button" title="Streamer mode options">
  <span id="dot"></span>
  <span id="label">Shield · watching</span>
  <svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
</button>
<script>
  let seq = 0
  document.getElementById('pill')?.addEventListener('click', () => {
    document.title = '${PILL_TITLE_PREFIX}menu:' + (++seq)
  })
  window.__mmSetPill = (tone, labelText, tooltipText) => {
    const pill = document.getElementById('pill')
    const dot = document.getElementById('dot')
    const label = document.getElementById('label')
    if (pill) {
      pill.classList.toggle('off', tone === 'off')
      if (tooltipText) pill.title = tooltipText
    }
    if (dot) {
      dot.classList.toggle('obs', tone === 'obs')
      dot.classList.toggle('standby', tone === 'standby')
      dot.classList.toggle('off', tone === 'off')
    }
    if (label && labelText) {
      label.textContent = labelText
    }
  }
</script>
</body>
</html>`

interface DaemonRect extends OcrRect {
  nameBoxes?: [number, number, number, number][]
}

interface DaemonFrame {
  displayId: number
  imgPath?: string
  w?: number
  h?: number
  skipped?: boolean
  ms: number
  rects?: DaemonRect[]
}

interface AiWorkerReply {
  ready?: boolean
  id?: number | null
  ms?: number
  hits?: [number, number, number, string][]
}

interface PendingAiFrame {
  display: Display
  imgPath: string
  rects: DaemonRect[]
}

const SHIELD_BIN = 'mm-shield'
const DAEMON_INTERVAL_MS = 350
const AI_COOLDOWN_MS = 1_500
const overlays = new Map<number, OverlayEntry>()
let shieldRunning = false
let showLocalOverlays = true
let obsFeedEnabled = false
let obsFeedProc: ChildProcess | null = null
let obsFeedDisplayId: number | null = null
let shieldDaemon: ChildProcess | null = null
let lastDaemonModesPayload = ''
let aiWorker: ChildProcess | null = null
let aiWorkerReady = false
let aiReqSeq = 0
const aiPending = new Map<number, PendingAiFrame>()
const aiInFlightDisplays = new Set<number>()
const aiLastTextByDisplay = new Map<number, string>()
const aiLastRunByDisplay = new Map<number, number>()
const aiLastSpansByDisplay = new Map<number, Map<number, [number, number][]>>()
const aiLastFrameByDisplay = new Map<number, PendingAiFrame>()
export type { BroadcastScope }
let broadcastScope: BroadcastScope = 'sensitive'
let screenMode: BroadcastScreenMode = 'shared'
let screenConfigs: Record<string, BroadcastScreenConfig> = {}
let protectedPatterns: string[] = [
  'worldview.localhost',
  'master-inbox',
  'nimbus',
  'frontdoor',
  'comment-dm',
  'acme-operator',
  'showandtell-portal',
  '-admin',
  '-inquiries',
  '-emails',
  'broadcast-shield-test',
  'mail.google.com',
  'superhuman.com',
  'mail.zoho.com',
  'x.com/messages',
  'web.whatsapp.com',
  'app.slack.com',
  'dashboard.stripe.com',
  'supabase.com',
  'dash.cloudflare.com',
  'vercel.com',
  'wise.com',
  'appstoreconnect.apple.com',
  'admin.shopify.com',
  'adsmanager.facebook.com',
  'business.facebook.com',
  'console.cloud.google.com'
]
let whitelistSites: string[] = [
  'storyboard-lab',
  'beat-director',
  'hook-factory',
  'yapcut',
  'caption-lab',
  'reelkit',
  'soundbites',
  'soundtrack',
  'music-video-lab',
  'motion-canvas-lab',
  'model-eval-lab',
  'local-imagegen',
  'thumbnail-lab',
  'mm-obs-feed',
  'x.com',
  'facebook.com',
  'youtube.com',
  'wikipedia.org'
]
let whitelistTerms: string[] = ['mightymouse', 'techguyver']
let activeBrowserUrl = ''
let lastFrontBundle: string | null | undefined = ''
const lastFrameByDisplay = new Map<number, PendingAiFrame>()
let activeUrlTimer: NodeJS.Timeout | null = null
let activeUrlInFlight = false
let scanTimer: NodeJS.Timeout | null = null
let scanInFlight = false
let shotSeq = 0
let lastLogAt = 0

function displayName(display: Display, allDisplays: readonly Display[]): string {
  const raw = (display.label || '').trim()
  const idx = allDisplays.findIndex((d) => d.id === display.id)
  const base = raw || (idx === 0 ? 'Main screen' : `Screen ${idx + 1}`)
  const primary = screen.getPrimaryDisplay()
  return allDisplays.length > 1 && display.id === primary.id && raw && !/main|built-in/i.test(raw)
    ? `${base} (Main)`
    : base
}

function effectiveConfigForDisplay(displayId: number): BroadcastScreenConfig {
  if (screenMode === 'per-screen') {
    const cfg = screenConfigs[String(displayId)]
    if (cfg) return cfg
  }
  return { scope: broadcastScope, blurStyle: currentBlurStyle }
}

function seedMissingScreenConfigs(): Record<string, BroadcastScreenConfig> {
  const next: Record<string, BroadcastScreenConfig> = { ...screenConfigs }
  for (const d of screen.getAllDisplays()) {
    const key = String(d.id)
    if (!next[key]) {
      next[key] = { scope: broadcastScope, blurStyle: currentBlurStyle }
    }
  }
  return next
}

function applyStyleToOverlay(entry: OverlayEntry, style: BroadcastBlurStyle): void {
  entry.lastStyle = style
  const overlayStyle = style === 'auto' ? 'soft' : style
  if (!entry.win.isDestroyed() && entry.ready) {
    void entry.win.webContents
      .executeJavaScript(`window.__mmSetShieldStyle(${JSON.stringify(overlayStyle)})`)
      .catch(() => {})
  }
}

export function setBroadcastScope(scope: BroadcastScope): void {
  broadcastScope = scope === 'everywhere' ? 'everywhere' : 'sensitive'
  reapplyLastFrames()
  refreshAllPills()
  syncDaemonModes()
}

export function setBroadcastScreenMode(mode: BroadcastScreenMode): void {
  screenMode = mode === 'per-screen' ? 'per-screen' : 'shared'
  if (screenMode === 'per-screen') {
    screenConfigs = seedMissingScreenConfigs()
  }
  for (const entry of overlays.values()) {
    const cfg = effectiveConfigForDisplay(entry.displayId)
    applyStyleToOverlay(entry, cfg.blurStyle)
    if (cfg.scope === 'off') {
      pushObsBoxes(entry.displayId, [], 0, 0)
      pushBoxes(entry, [], { kind: 'screen-off' })
      entry.lastCount = 0
    }
  }
  reapplyLastFrames()
  refreshAllPills()
  syncDaemonModes()
}

export function setBroadcastScreenConfigs(configs: Record<string, BroadcastScreenConfig>): void {
  screenConfigs = { ...configs }
  for (const entry of overlays.values()) {
    const cfg = effectiveConfigForDisplay(entry.displayId)
    applyStyleToOverlay(entry, cfg.blurStyle)
    if (cfg.scope === 'off') {
      pushObsBoxes(entry.displayId, [], 0, 0)
      pushBoxes(entry, [], { kind: 'screen-off' })
      entry.lastCount = 0
    }
  }
  reapplyLastFrames()
  refreshAllPills()
  syncDaemonModes()
}

export function getBroadcastScreensInfo(): BroadcastScreenInfo[] {
  const displays = screen.getAllDisplays()
  const primaryId = screen.getPrimaryDisplay().id
  return displays.map((d) => {
    const cfg = effectiveConfigForDisplay(d.id)
    return {
      id: d.id,
      label: displayName(d, displays),
      primary: d.id === primaryId,
      width: d.bounds.width,
      height: d.bounds.height,
      scope: cfg.scope,
      blurStyle: cfg.blurStyle
    }
  })
}

export function getBroadcastScreenConfigsSnapshot(): Record<string, BroadcastScreenConfig> {
  return seedMissingScreenConfigs()
}

export function setBroadcastProtectedSites(raw: string): void {
  protectedPatterns = raw
    .split(/[,\n]+/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, ''))
    .filter(Boolean)
  reapplyLastFrames()
  refreshAllPills()
  syncDaemonModes()
}

export function setBroadcastWhitelist(raw: string): void {
  const entries = raw
    .split(/[,\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  whitelistSites = entries
  whitelistTerms = entries.filter((e) => !e.includes('.') && !e.includes('/'))
  reapplyLastFrames()
  refreshAllPills()
  syncDaemonModes()
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'file:') return 'localhost'
    return parsed.hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

function bestMatchLen(haystack: string, patterns: readonly string[]): number {
  const lower = haystack.toLowerCase()
  let best = 0
  for (const p of patterns) {
    if (p === 'localhost') {
      if (
        lower.includes('localhost') ||
        lower.startsWith('file://') ||
        lower.includes('broadcast-shield-test')
      ) {
        best = Math.max(best, p.length)
      }
    } else if (lower.includes(p)) {
      best = Math.max(best, p.length)
    }
  }
  return best
}

const ADDRESS_RE =
  /(?<![a-z0-9.@-])((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*|(?:\d{1,3}\.){3}\d{1,3}|localhost)(?![a-z0-9@-])(:\d+)?(?:(\/\S*)|[?#]\S*)?/g

function addressesIn(text: string): { host: string; port: string; path: string }[] {
  const lower = text.trim().toLowerCase()
  if (lower.startsWith('file://')) return [{ host: 'localhost', port: '', path: lower.slice(7) }]
  return [...lower.matchAll(ADDRESS_RE)].map((m) => ({
    host: m[1].replace(/^www\./, ''),
    port: m[2] ?? '',
    path: m[3] ?? ''
  }))
}

function whitelistMatchLen(text: string): number {
  const addresses = addressesIn(text)
  if (!addresses.length) return 0
  const lens = addresses.map(({ host, path }) => {
    let best = 0
    for (const entry of whitelistSites) {
      const slash = entry.indexOf('/')
      const site = (slash < 0 ? entry : entry.slice(0, slash)).replace(/^www\./, '')
      const prefix = slash < 0 ? '' : entry.slice(slash)
      if (!site) continue
      const hostOk = site.includes('.')
        ? host === site || host.endsWith(`.${site}`)
        : host === site || host === `${site}.localhost`
      if (hostOk && path.startsWith(prefix)) best = Math.max(best, site.length + prefix.length)
    }
    return best
  })
  return Math.min(...lens)
}

function protectedMatchLen(text: string): number {
  const addresses = addressesIn(text)
  if (!addresses.length) return 0
  let best = 0
  for (const { host, port, path } of addresses) {
    best = Math.max(
      best,
      bestMatchLen(`${host}${path}`, protectedPatterns),
      bestMatchLen(`${host}${port}${path}`, protectedPatterns)
    )
  }
  return best
}

function classifyUrlOrBar(text: string): 'protect' | 'skip' | 'none' {
  if (!text) return 'none'
  const pLen = protectedMatchLen(text)
  const wLen = whitelistMatchLen(text)
  if (pLen === 0 && wLen === 0) return 'none'
  return pLen >= wLen ? 'protect' : 'skip'
}

export function isBroadcastUrlProtected(url: string): boolean {
  return classifyUrlOrBar(url) === 'protect'
}

function extractHostFromBarText(text: string): string {
  const match = text.match(/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i)
  return match ? match[1].toLowerCase().replace(/^www\./, '') : ''
}

function evaluateDisplayProtection(
  displayId: number,
  rects: DaemonRect[]
):
  | { protect: true }
  | { protect: false; status: Exclude<DisplayShieldStatus, { kind: 'active' }> } {
  const cfg = effectiveConfigForDisplay(displayId)
  if (cfg.scope === 'off') {
    return { protect: false, status: { kind: 'screen-off' } }
  }
  let skippedBar: string | null = null
  for (const r of rects) {
    if (r.y > URL_BAR_MAX_Y) continue
    const verdict = classifyUrlOrBar(r.text)
    if (verdict === 'protect') return { protect: true }
    if (verdict === 'skip') skippedBar ??= r.text
  }
  const singleDisplay = screen.getAllDisplays().length <= 1
  const frontBundle = context.currentForeignFrontmostBundleId()
  if (frontBundle && SENSITIVE_APP_BUNDLES.has(frontBundle)) return { protect: true }
  const urlDisagrees =
    singleDisplay && activeBrowserUrl !== '' && classifyUrlOrBar(activeBrowserUrl) !== 'skip'
  if (skippedBar !== null && !urlDisagrees) {
    return {
      protect: false,
      status: {
        kind: 'whitelisted',
        host: extractHostFromBarText(skippedBar) || hostOf(activeBrowserUrl)
      }
    }
  }
  if (cfg.scope === 'everywhere') {
    if (singleDisplay && activeBrowserUrl && classifyUrlOrBar(activeBrowserUrl) === 'skip') {
      return {
        protect: false,
        status: { kind: 'whitelisted', host: hostOf(activeBrowserUrl) }
      }
    }
    return { protect: true }
  }
  if (activeBrowserUrl) {
    const verdict = classifyUrlOrBar(activeBrowserUrl)
    if (verdict === 'protect') return { protect: true }
    if (verdict === 'skip') {
      return {
        protect: false,
        status: { kind: 'whitelisted', host: hostOf(activeBrowserUrl) }
      }
    }
  }
  if (frontBundle && BROWSER_BUNDLES.has(frontBundle)) {
    return {
      protect: false,
      status: {
        kind: 'sensitive-standby',
        contextLabel: hostOf(activeBrowserUrl) || 'this browser tab'
      }
    }
  }
  return {
    protect: false,
    status: { kind: 'sensitive-standby', contextLabel: 'this screen' }
  }
}

function pollActiveBrowserUrl(): void {
  if (!shieldRunning || activeUrlInFlight || process.platform !== 'darwin') return
  const frontBundle = context.currentForeignFrontmostBundleId()
  const frontChanged = frontBundle !== lastFrontBundle
  lastFrontBundle = frontBundle
  if (!frontBundle || !BROWSER_BUNDLES.has(frontBundle)) {
    activeBrowserUrl = ''
    if (frontChanged) {
      reapplyLastFrames('keep-covered')
      syncDaemonModes()
    }
    return
  }
  let script = ''
  if (frontBundle === 'com.google.Chrome') {
    script = 'tell application "Google Chrome" to return URL of active tab of front window'
  } else if (frontBundle === 'com.apple.Safari') {
    script = 'tell application "Safari" to return URL of current tab of window 1'
  } else if (frontBundle === 'company.thebrowser.Browser') {
    script = 'tell application "Arc" to return URL of active tab of front window'
  } else if (frontBundle === 'com.brave.Browser') {
    script = 'tell application "Brave Browser" to return URL of active tab of front window'
  }
  if (!script) return
  activeUrlInFlight = true
  execFile('/usr/bin/osascript', ['-e', script], { timeout: 1_000 }, (err, stdout) => {
    activeUrlInFlight = false
    if (!shieldRunning) return
    const nextUrl = !err && stdout ? stdout.trim() : ''
    if (nextUrl !== activeBrowserUrl) {
      activeBrowserUrl = nextUrl
      reapplyLastFrames('keep-covered')
      syncDaemonModes()
    }
  })
}

// The daemon sends nothing for an unchanged screen, so every rule change must re-judge the last frame.
function reapplyLastFrames(mode: 'full' | 'keep-covered' = 'full', onlyDisplay?: number): void {
  if (!shieldRunning) return
  const displays = screen.getAllDisplays()
  for (const [id, last] of lastFrameByDisplay) {
    if (onlyDisplay !== undefined && id !== onlyDisplay) continue
    const display = displays.find((d) => d.id === id)
    const entry = overlays.get(id)
    if (!display || !entry) continue
    const showsActivePage =
      displays.length === 1 || last.rects.some((r) => r.y <= URL_BAR_MAX_Y && isActiveHost(r.text))
    if (
      mode === 'keep-covered' &&
      entry.lastCount > 0 &&
      !(activeBrowserUrl && showsActivePage) &&
      !evaluateDisplayProtection(id, last.rects).protect
    ) {
      continue
    }
    applyFrameToDisplay(display, last.imgPath, last.rects, 0)
    dispatchAiFrame(display, last.imgPath, last.rects)
  }
}

function isActiveHost(text: string): boolean {
  const host = hostOf(activeBrowserUrl)
  return host !== '' && addressesIn(text).some((a) => a.host === host)
}

function isTermWhitelisted(snippet: string): boolean {
  if (!whitelistTerms.length) return false
  const lower = snippet.toLowerCase()
  return whitelistTerms.some((t) => lower.includes(t))
}
let currentBlurStyle: BroadcastBlurStyle = 'auto'
export type BroadcastPillAction =
  | BroadcastBlurStyle
  | 'scope-sensitive'
  | 'scope-everywhere'
  | 'screen-mode-shared'
  | 'screen-mode-per-screen'
  | 'screen-off-only'
  | 'screen-scope'
  | 'screen-style'
  | 'toggle-site'
  | 'toggle-local'
  | 'toggle-obs'
  | 'settings'
  | 'off'

export interface BroadcastPillActionPayload {
  siteHost?: string
  siteUrl?: string
  siteAction?: 'protect' | 'unprotect' | 'skip'
  displayId?: number
  scope?: BroadcastScreenScope
  blurStyle?: BroadcastBlurStyle
}

let pillActionHandler:
  | ((action: BroadcastPillAction, payload?: BroadcastPillActionPayload) => void)
  | null = null

export function setBroadcastPillHandler(
  fn: (action: BroadcastPillAction, payload?: BroadcastPillActionPayload) => void
): void {
  pillActionHandler = fn
}

let recorderTimer: NodeJS.Timeout | null = null
let recorderAutoEnabled = false
let recorderDismissed = false
let recorderCallback: ((on: boolean) => void) | null = null
let broadcastCurrentlyOn = false

function mergeBoxes(boxes: BlurBox[]): BlurBox[] {
  if (boxes.length <= 1) return boxes
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
  const out: BlurBox[] = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    const prev = out[out.length - 1]
    const sameRow = Math.abs(cur.y - prev.y) <= Math.max(prev.h, cur.h) * 0.5
    const overlapsX = cur.x <= prev.x + prev.w + 4 && cur.x + cur.w >= prev.x - 4
    if (sameRow && overlapsX) {
      const right = Math.max(prev.x + prev.w, cur.x + cur.w)
      const bottom = Math.max(prev.y + prev.h, cur.y + cur.h)
      prev.x = Math.min(prev.x, cur.x)
      prev.y = Math.min(prev.y, cur.y)
      prev.w = right - prev.x
      prev.h = bottom - prev.y
    } else {
      out.push(cur)
    }
  }
  return out
}

function ensureOverlay(display: Display): OverlayEntry {
  const existing = overlays.get(display.id)
  if (existing && !existing.win.isDestroyed() && !existing.pillWin.isDestroyed()) {
    const cur = existing.win.getBounds()
    const b = display.bounds
    if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) {
      existing.win.setBounds(b)
      existing.pillWin.setBounds({
        x: b.x + b.width - PILL_WIDTH - PILL_RIGHT_OFFSET,
        y: b.y + b.height - PILL_HEIGHT - PILL_BOTTOM_OFFSET,
        width: PILL_WIDTH,
        height: PILL_HEIGHT
      })
    }
    return existing
  }
  const { x, y, width, height } = display.bounds
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  // No setContentProtection(true): OBS/Zoom/Screen Studio must capture these blur boxes.
  win.setAlwaysOnTop(true, 'screen-saver')
  chrome.showOnAllWorkspaces(win)
  win.setIgnoreMouseEvents(true)

  const pillWin = new BrowserWindow({
    x: x + width - PILL_WIDTH - PILL_RIGHT_OFFSET,
    y: y + height - PILL_HEIGHT - PILL_BOTTOM_OFFSET,
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    acceptFirstMouse: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  })
  pillWin.setAlwaysOnTop(true, 'screen-saver')
  chrome.showOnAllWorkspaces(pillWin)

  const initialCfg = effectiveConfigForDisplay(display.id)
  const initialStatus: DisplayShieldStatus =
    initialCfg.scope === 'off' ? { kind: 'screen-off' } : { kind: 'active', count: 0 }
  const entry: OverlayEntry = {
    displayId: display.id,
    win,
    pillWin,
    ready: false,
    pillReady: false,
    lastPayload: '',
    lastCount: -1,
    lastTextSig: '',
    lastStyle: initialCfg.blurStyle,
    lastStatus: initialStatus,
    winVisible: true
  }
  win.webContents.once('did-finish-load', () => {
    entry.ready = true
    applyStyleToOverlay(entry, effectiveConfigForDisplay(display.id).blurStyle)
    if (overlays.get(display.id) === entry) reapplyLastFrames('full', display.id)
  })
  pillWin.webContents.once('did-finish-load', () => {
    entry.pillReady = true
    renderPillForEntry(entry)
  })
  pillWin.webContents.on('page-title-updated', (event, title) => {
    if (!title.startsWith(PILL_TITLE_PREFIX)) return
    event.preventDefault()
    const action = title.slice(PILL_TITLE_PREFIX.length).split(':')[0]
    if (action === 'menu') {
      popupPillMenu(pillWin, display.id)
    }
  })
  win.on('closed', () => {
    if (!pillWin.isDestroyed()) pillWin.destroy()
    if (overlays.get(display.id) === entry) overlays.delete(display.id)
  })
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`)
  void pillWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PILL_HTML)}`)
  overlays.set(display.id, entry)
  return entry
}

const BLUR_STYLE_LABELS: Record<BroadcastBlurStyle, string> = {
  auto: 'Auto',
  soft: 'Soft blur',
  strong: 'Strong dark bar',
  fake: 'Fake dummy values'
}

const SCREEN_SCOPE_SHORT: Record<BroadcastScreenScope, string> = {
  off: 'Off',
  sensitive: 'Sensitive only',
  everywhere: 'Everywhere'
}

function shortHostLabel(host: string): string {
  if (!host) return 'site'
  return host.length > 16 ? `${host.slice(0, 15)}…` : host
}

function describePillState(entry: OverlayEntry): {
  tone: 'active' | 'obs' | 'standby' | 'off'
  label: string
  tooltip: string
  menuSummary: string
} {
  const cfg = effectiveConfigForDisplay(entry.displayId)
  const styleLabel = BLUR_STYLE_LABELS[cfg.blurStyle]
  const st = entry.lastStatus
  if (cfg.scope === 'off' || st.kind === 'screen-off') {
    return {
      tone: 'off',
      label: 'Shield off · this screen',
      tooltip: 'Streamer mode is off on this screen. Click to turn it on.',
      menuSummary: 'Off on this screen'
    }
  }
  if (st.kind === 'whitelisted') {
    const shortHost = shortHostLabel(st.host)
    return {
      tone: 'standby',
      label: `Shield · ${shortHost} skipped`,
      tooltip: st.host
        ? `Not blurring ${st.host} (on your Never blur list). Click to protect it.`
        : 'Not blurring this site (on your Never blur list). Click for options.',
      menuSummary: st.host
        ? `Not blurring ${st.host} (Never blur list)`
        : 'Not blurring (Never blur list)'
    }
  }
  if (st.kind === 'sensitive-standby') {
    return {
      tone: 'standby',
      label: 'Shield · sensitive only',
      tooltip: `Not blurring ${st.contextLabel} because Streamer mode is set to Sensitive sites only. Click to blur everywhere.`,
      menuSummary: `Standing by - not blurring ${st.contextLabel} (Sensitive sites only)`
    }
  }
  const obsOnly = obsFeedEnabled && !showLocalOverlays
  const prefix = obsOnly ? 'OBS 2s' : 'Shield'
  const count = Math.max(0, st.count)
  return {
    tone: obsOnly ? 'obs' : 'active',
    label: count > 0 ? `${prefix} · ${count} hidden` : `${prefix} · watching`,
    tooltip:
      count > 0
        ? `Streamer mode is active (${styleLabel}) - hiding ${count} item${count === 1 ? '' : 's'}. Click for options.`
        : `Streamer mode is watching this screen (${styleLabel}). Click for options.`,
    menuSummary:
      count > 0
        ? `Hiding ${count} item${count === 1 ? '' : 's'} (${SCREEN_SCOPE_SHORT[cfg.scope]})`
        : `Watching (${SCREEN_SCOPE_SHORT[cfg.scope]})`
  }
}

function renderPillForEntry(entry: OverlayEntry): void {
  if (entry.pillWin.isDestroyed() || !entry.pillReady) return
  const view = describePillState(entry)
  const key = `${view.tone}|${view.label}|${view.tooltip}`
  if (entry.lastPillKey === key) return
  entry.lastPillKey = key
  void entry.pillWin.webContents
    .executeJavaScript(
      `window.__mmSetPill(${JSON.stringify(view.tone)}, ${JSON.stringify(view.label)}, ${JSON.stringify(view.tooltip)})`
    )
    .catch(() => {})
}

function popupPillMenu(anchorWin: BrowserWindow, displayId: number): void {
  const displays = screen.getAllDisplays()
  const multiScreen = displays.length > 1
  const thisDisplay = displays.find((d) => d.id === displayId)
  const thisLabel = thisDisplay ? displayName(thisDisplay, displays) : 'This screen'
  const entry = overlays.get(displayId)
  const cfg = effectiveConfigForDisplay(displayId)
  const perScreenActive = multiScreen && screenMode === 'per-screen'
  const statusLine = entry
    ? `${multiScreen ? `${thisLabel} · ` : ''}${describePillState(entry).menuSummary}`
    : thisLabel

  const siteUrl = activeBrowserUrl
  const currentHost = hostOf(siteUrl)
  const hostProtected = currentHost ? isBroadcastUrlProtected(activeBrowserUrl) : false
  const siteToggleItem: Electron.MenuItemConstructorOptions[] =
    currentHost && cfg.scope !== 'off'
      ? [
          {
            label:
              cfg.scope === 'sensitive'
                ? hostProtected
                  ? `✓ Protecting ${currentHost} (click to skip)`
                  : `+ Protect ${currentHost}`
                : `Skip ${currentHost} (add to Never blur)`,
            click: () =>
              pillActionHandler?.('toggle-site', {
                siteHost: currentHost,
                siteUrl,
                siteAction:
                  cfg.scope !== 'sensitive' ? 'skip' : hostProtected ? 'unprotect' : 'protect'
              })
          },
          { type: 'separator' }
        ]
      : []

  const screenModeSection: Electron.MenuItemConstructorOptions[] = multiScreen
    ? [
        { label: 'Screens', enabled: false },
        {
          label: 'Same settings on all screens',
          type: 'radio',
          checked: screenMode === 'shared',
          click: () => pillActionHandler?.('screen-mode-shared')
        },
        {
          label: 'Set per screen',
          type: 'radio',
          checked: screenMode === 'per-screen',
          click: () => pillActionHandler?.('screen-mode-per-screen')
        },
        ...(screenMode === 'shared'
          ? [
              {
                label: `Turn off just ${thisLabel}`,
                click: () => pillActionHandler?.('screen-off-only', { displayId })
              }
            ]
          : []),
        { type: 'separator' }
      ]
    : []

  const scopeHeader = perScreenActive ? `This screen (${thisLabel})` : 'Where to blur'
  const scopeItems: Electron.MenuItemConstructorOptions[] = [
    { label: scopeHeader, enabled: false },
    ...(perScreenActive
      ? [
          {
            label: 'Off on this screen',
            type: 'radio' as const,
            checked: cfg.scope === 'off',
            click: () => pillActionHandler?.('screen-scope', { displayId, scope: 'off' })
          }
        ]
      : []),
    {
      label: 'Sensitive sites only (localhost, Gmail, DMs, Stripe…)',
      type: 'radio',
      checked: cfg.scope === 'sensitive',
      click: () =>
        perScreenActive
          ? pillActionHandler?.('screen-scope', { displayId, scope: 'sensitive' })
          : pillActionHandler?.('scope-sensitive')
    },
    {
      label: 'Everywhere (except whitelist)',
      type: 'radio',
      checked: cfg.scope === 'everywhere',
      click: () =>
        perScreenActive
          ? pillActionHandler?.('screen-scope', { displayId, scope: 'everywhere' })
          : pillActionHandler?.('scope-everywhere')
    }
  ]

  const styleSection: Electron.MenuItemConstructorOptions[] =
    cfg.scope === 'off'
      ? []
      : [
          { type: 'separator' },
          { label: perScreenActive ? `Mask style (${thisLabel})` : 'Mask style', enabled: false },
          {
            label: 'Auto (Fake in app, Soft blur outside)',
            type: 'radio',
            checked: cfg.blurStyle === 'auto',
            click: () =>
              perScreenActive
                ? pillActionHandler?.('screen-style', { displayId, blurStyle: 'auto' })
                : pillActionHandler?.('auto')
          },
          {
            label: 'Soft blur',
            type: 'radio',
            checked: cfg.blurStyle === 'soft',
            click: () =>
              perScreenActive
                ? pillActionHandler?.('screen-style', { displayId, blurStyle: 'soft' })
                : pillActionHandler?.('soft')
          },
          {
            label: 'Strong dark bar',
            type: 'radio',
            checked: cfg.blurStyle === 'strong',
            click: () =>
              perScreenActive
                ? pillActionHandler?.('screen-style', { displayId, blurStyle: 'strong' })
                : pillActionHandler?.('strong')
          },
          {
            label: 'Fake dummy values',
            type: 'radio',
            checked: cfg.blurStyle === 'fake',
            click: () =>
              perScreenActive
                ? pillActionHandler?.('screen-style', { displayId, blurStyle: 'fake' })
                : pillActionHandler?.('fake')
          }
        ]

  const otherScreens = displays.filter((d) => d.id !== displayId)
  const otherScreensSection: Electron.MenuItemConstructorOptions[] =
    perScreenActive && otherScreens.length > 0
      ? [
          { type: 'separator' },
          { label: 'Other screens', enabled: false },
          ...otherScreens.map((d): Electron.MenuItemConstructorOptions => {
            const otherCfg = effectiveConfigForDisplay(d.id)
            const name = displayName(d, displays)
            return {
              label: `${name} - ${SCREEN_SCOPE_SHORT[otherCfg.scope]}`,
              submenu: [
                {
                  label: 'Off',
                  type: 'radio',
                  checked: otherCfg.scope === 'off',
                  click: () =>
                    pillActionHandler?.('screen-scope', { displayId: d.id, scope: 'off' })
                },
                {
                  label: 'Sensitive sites only',
                  type: 'radio',
                  checked: otherCfg.scope === 'sensitive',
                  click: () =>
                    pillActionHandler?.('screen-scope', { displayId: d.id, scope: 'sensitive' })
                },
                {
                  label: 'Everywhere',
                  type: 'radio',
                  checked: otherCfg.scope === 'everywhere',
                  click: () =>
                    pillActionHandler?.('screen-scope', { displayId: d.id, scope: 'everywhere' })
                },
                { type: 'separator' },
                { label: 'Mask style', enabled: false },
                ...(['auto', 'soft', 'strong', 'fake'] as const).map((style) => ({
                  label: BLUR_STYLE_LABELS[style],
                  type: 'radio' as const,
                  checked: otherCfg.blurStyle === style,
                  click: () =>
                    pillActionHandler?.('screen-style', { displayId: d.id, blurStyle: style })
                }))
              ]
            }
          })
        ]
      : []

  const menu = Menu.buildFromTemplate([
    { label: statusLine, enabled: false },
    { type: 'separator' },
    ...siteToggleItem,
    ...screenModeSection,
    ...scopeItems,
    ...styleSection,
    ...otherScreensSection,
    { type: 'separator' },
    { label: 'Output', enabled: false },
    {
      label: 'Show blur on my screen',
      type: 'checkbox',
      checked: showLocalOverlays,
      click: () => pillActionHandler?.('toggle-local')
    },
    {
      label: '2s buffered OBS feed (zero flash)',
      type: 'checkbox',
      checked: obsFeedEnabled,
      click: () => pillActionHandler?.('toggle-obs')
    },
    ...(obsFeedEnabled
      ? [
          {
            label: 'Open OBS feed preview',
            click: () => void shell.openExternal(OBS_FEED_URL)
          },
          {
            label: 'Copy OBS Browser Source URL',
            click: () => clipboard.writeText(OBS_FEED_URL)
          }
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Protected sites & whitelist…',
      click: () => pillActionHandler?.('settings')
    },
    {
      label: 'Turn off Streamer mode (Cmd+Opt+Shift+B)',
      click: () => pillActionHandler?.('off')
    }
  ])
  menu.popup({ window: anchorWin })
}

function getFocusedOwnWindowBounds(): Electron.Rectangle[] {
  const overlayWins = new Set<BrowserWindow>()
  for (const e of overlays.values()) {
    overlayWins.add(e.win)
    overlayWins.add(e.pillWin)
  }
  const out: Electron.Rectangle[] = []
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || overlayWins.has(w) || !w.isVisible()) continue
    if (!w.isFocused()) continue
    out.push(w.getBounds())
  }
  return out
}

function isInsideBoundsList(bounds: Electron.Rectangle[], absX: number, absY: number): boolean {
  for (const b of bounds) {
    if (absX >= b.x && absX <= b.x + b.width && absY >= b.y && absY <= b.y + b.height) {
      return true
    }
  }
  return false
}

function pushObsBoxes(displayId: number, boxes: BlurBox[], offX: number, offY: number): void {
  if (!obsFeedProc || obsFeedDisplayId !== displayId) return
  const cfg = effectiveConfigForDisplay(displayId)
  const overlayStyle = cfg.blurStyle === 'strong' ? 'strong' : 'soft'
  const payload = {
    ts: Date.now(),
    style: overlayStyle,
    boxes: boxes.map((b) => ({ x: b.x + offX, y: b.y + offY, w: b.w, h: b.h }))
  }
  try {
    obsFeedProc.stdin?.write(JSON.stringify(payload) + '\n')
  } catch {
    /* ignore */
  }
}

function pushBoxes(
  entry: OverlayEntry,
  boxes: BlurBox[],
  status: DisplayShieldStatus = { kind: 'active', count: boxes.length }
): void {
  entry.lastStatus = status
  const inactive = status.kind !== 'active'
  const wantHidden = !showLocalOverlays || inactive || boxes.length === 0
  if (!showLocalOverlays || inactive) {
    if (!entry.win.isDestroyed() && entry.ready && entry.lastPayload !== '[]') {
      entry.lastPayload = '[]'
      void entry.win.webContents.executeJavaScript('window.__mmSetShieldBoxes([])').catch(() => {})
    }
  } else if (!entry.win.isDestroyed() && entry.ready) {
    const payload = JSON.stringify(boxes)
    if (payload !== entry.lastPayload) {
      entry.lastPayload = payload
      void entry.win.webContents
        .executeJavaScript(`window.__mmSetShieldBoxes(${payload})`)
        .catch(() => {})
    }
  }
  if (!entry.win.isDestroyed()) {
    if (wantHidden && entry.winVisible !== false) {
      entry.winVisible = false
      if (typeof entry.win.hide === 'function') entry.win.hide()
    } else if (!wantHidden && entry.winVisible !== true) {
      entry.winVisible = true
      if (typeof entry.win.showInactive === 'function') entry.win.showInactive()
    }
  }
  renderPillForEntry(entry)
}

function syncDaemonModes(): void {
  if (!shieldDaemon?.stdin) return
  const modes: Record<string, 'full' | 'bar' | 'off'> = {}
  const frontBundle = context.currentForeignFrontmostBundleId()
  const frontSensitive = Boolean(frontBundle && SENSITIVE_APP_BUNDLES.has(frontBundle))
  const activeUrlVerdict = activeBrowserUrl ? classifyUrlOrBar(activeBrowserUrl) : 'none'
  for (const d of screen.getAllDisplays()) {
    const cfg = effectiveConfigForDisplay(d.id)
    if (cfg.scope === 'off') {
      modes[String(d.id)] = 'off'
      continue
    }
    if (frontSensitive || activeUrlVerdict === 'protect') {
      modes[String(d.id)] = 'full'
      continue
    }
    const entry = overlays.get(d.id)
    const st = entry?.lastStatus
    if (st && (st.kind === 'whitelisted' || st.kind === 'sensitive-standby')) {
      modes[String(d.id)] = 'bar'
    } else if (cfg.scope === 'sensitive' && activeUrlVerdict === 'skip') {
      modes[String(d.id)] = 'bar'
    } else {
      modes[String(d.id)] = 'full'
    }
  }
  const payload = JSON.stringify({ modes })
  if (payload === lastDaemonModesPayload) return
  lastDaemonModesPayload = payload
  try {
    shieldDaemon.stdin.write(payload + '\n')
  } catch {
    /* ignore */
  }
}

function applyFrameToDisplay(
  display: Display,
  _imgPath: string,
  rects: DaemonRect[],
  elapsedMs: number,
  extraSpans?: Map<number, [number, number][]>,
  frameW?: number,
  frameH?: number
): { displayId: number; ocrLines: number; blurred: number; ms: number; changed: boolean; protected: boolean } {
  const entry = ensureOverlay(display)
  const verdict = evaluateDisplayProtection(display.id, rects)
  if (!verdict.protect) {
    pushObsBoxes(display.id, [], 0, 0)
    pushBoxes(entry, [], verdict.status)
    syncDaemonModes()
    const changed = entry.lastCount !== 0
    entry.lastCount = 0
    return { displayId: display.id, ocrLines: rects.length, blurred: 0, ms: elapsedMs, changed, protected: false }
  }
  const activeExtraSpans = extraSpans ?? aiLastSpansByDisplay.get(display.id)
  const boxes: BlurBox[] = []
  for (let idx = 0; idx < rects.length; idx++) {
    const r = rects[idx]
    if (r.nameBoxes?.length && !isTermWhitelisted(r.text)) {
      const fakeName = fakeReplacementFor(r.text, 'person')
      for (const [nx, ny, nw, nh] of r.nameBoxes) {
        boxes.push({
          x: Math.max(0, nx - PAD_X),
          y: Math.max(0, ny - PAD_Y),
          w: Math.max(MIN_BOX_W, nw + PAD_X * 2),
          h: Math.max(MIN_BOX_H, nh + PAD_Y * 2),
          fake: fakeName,
          mono: false
        })
      }
    }
    const aiSpans = activeExtraSpans?.get(idx) ?? []
    const spans = [...findSensitiveSpans(r.text), ...(r.names ?? []), ...aiSpans]
    if (!spans.length) continue
    const len = Math.max(1, r.text.length)
    const maxReasonableLineW = Math.max(120, len * Math.max(10, r.h) * MAX_CHAR_ASPECT)
    if (r.w > maxReasonableLineW) continue
    for (const [start, end] of spans) {
      const snippet = r.text.slice(start, end)
      if (isTermWhitelisted(snippet)) continue
      const kind = inferSensitiveKind(snippet)
      const spanLen = Math.max(1, end - start)
      const rawW = (spanLen / len) * r.w + PAD_X * 2
      const maxSpanW = Math.max(60, spanLen * Math.max(10, r.h) * MAX_CHAR_ASPECT + PAD_X * 2)
      const subX = Math.max(0, Math.floor(r.x + (start / len) * r.w - PAD_X))
      const subW = Math.max(MIN_BOX_W, Math.ceil(Math.min(rawW, maxSpanW)))
      const subY = Math.max(0, Math.floor(r.y - PAD_Y))
      const subH = Math.max(MIN_BOX_H, Math.ceil(r.h + PAD_Y * 2))
      boxes.push({
        x: subX,
        y: subY,
        w: subW,
        h: subH,
        fake: fakeReplacementFor(snippet, kind),
        mono:
          kind === 'secret' || kind === 'jwt' || kind === 'ip' || kind === 'card' || kind === 'path'
      })
    }
  }
  const merged = mergeBoxes(boxes)
  const textSig = rects
    .slice(0, 12)
    .map((r) => r.text.slice(0, 12))
    .join('|')
  if (entry.lastTextSig && entry.lastTextSig !== textSig) {
    const prevParts = new Set(entry.lastTextSig.split('|'))
    const curParts = textSig.split('|')
    const overlap = curParts.filter((p) => prevParts.has(p)).length
    if (curParts.length > 0 && overlap / curParts.length < 0.4) {
      aiLastSpansByDisplay.delete(display.id)
    }
  }
  entry.lastTextSig = textSig

  const winBounds = entry.win.isDestroyed() ? display.bounds : entry.win.getBounds()
  const offX = winBounds.x - display.bounds.x
  const offY = winBounds.y - display.bounds.y
  const readyBoxes: BlurBox[] = []
  if (merged.length > 0) {
    const scaleX = frameW && frameW > 0 ? display.bounds.width / frameW : 1
    const scaleY = frameH && frameH > 0 ? display.bounds.height / frameH : 1
    const focusedOwnBounds = getFocusedOwnWindowBounds()
    for (const b of merged) {
      const absX = display.bounds.x + Math.round(b.x * scaleX)
      const absY = display.bounds.y + Math.round(b.y * scaleY)
      if (focusedOwnBounds.length && isInsideBoundsList(focusedOwnBounds, absX, absY)) continue
      b.x = Math.round(b.x * scaleX - offX)
      b.y = Math.round(b.y * scaleY - offY)
      b.w = Math.round(b.w * scaleX)
      b.h = Math.round(b.h * scaleY)
      readyBoxes.push(b)
    }
  }
  pushObsBoxes(display.id, readyBoxes, offX, offY)
  pushBoxes(entry, readyBoxes)
  syncDaemonModes()
  const changed = readyBoxes.length !== entry.lastCount
  entry.lastCount = readyBoxes.length
  return {
    displayId: display.id,
    ocrLines: rects.length,
    blurred: readyBoxes.length,
    ms: elapsedMs,
    changed,
    protected: true
  }
}

async function scanDisplay(display: Display): Promise<{
  displayId: number
  ocrLines: number
  blurred: number
  ms: number
  changed: boolean
}> {
  const t0 = Date.now()
  const entry = ensureOverlay(display)
  if (effectiveConfigForDisplay(display.id).scope === 'off') {
    pushObsBoxes(display.id, [], 0, 0)
    pushBoxes(entry, [], { kind: 'screen-off' })
    const changed = entry.lastCount !== 0
    entry.lastCount = 0
    return { displayId: display.id, ocrLines: 0, blurred: 0, ms: Date.now() - t0, changed }
  }
  const tmpPath = join(tmpdir(), `mm-shield-${process.pid}-${display.id}-${++shotSeq % 8}.jpg`)
  try {
    const ok = await input.captureScreenWithoutUs(tmpPath, display.size.width, display.id)
    if (!ok || !shieldRunning) {
      return { displayId: display.id, ocrLines: 0, blurred: 0, ms: Date.now() - t0, changed: false }
    }
    const rects = await ocrRects(tmpPath, true, true)
    if (!shieldRunning) {
      return { displayId: display.id, ocrLines: 0, blurred: 0, ms: Date.now() - t0, changed: false }
    }
    return applyFrameToDisplay(display, tmpPath, rects, Date.now() - t0)
  } catch (err) {
    devLog.error('[broadcast-shield] scan error', err)
    return { displayId: display.id, ocrLines: 0, blurred: 0, ms: Date.now() - t0, changed: false }
  } finally {
    void unlink(tmpPath).catch(() => {})
  }
}

function startAiWorker(): void {
  if (aiWorker) return
  const pythonBin = join(homedir(), '.mightymouse', 'privacy-filter-venv', 'bin', 'python')
  const workerScript = join(app.getAppPath(), 'scripts', 'privacy-filter-worker.py')
  if (!existsSync(pythonBin) || !existsSync(workerScript)) return
  const proc = spawn(pythonBin, [workerScript], { stdio: ['pipe', 'pipe', 'pipe'] })
  aiWorker = proc
  aiWorkerReady = false
  let buf = ''
  proc.stdout.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf-8')
    let nl = buf.indexOf('\n')
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      nl = buf.indexOf('\n')
      if (!line) continue
      try {
        const msg = JSON.parse(line) as AiWorkerReply
        if (msg.ready) {
          aiWorkerReady = true
          devLog.log('[broadcast-shield] local piiranha PII worker ready')
          for (const frame of aiLastFrameByDisplay.values()) {
            dispatchAiFrame(frame.display, frame.imgPath, frame.rects)
          }
          continue
        }
        if (typeof msg.id !== 'number') continue
        const pending = aiPending.get(msg.id)
        aiPending.delete(msg.id)
        if (!pending) continue
        aiInFlightDisplays.delete(pending.display.id)
        if (!shieldRunning || !msg.hits?.length) continue
        const extra = new Map<number, [number, number][]>()
        for (const [lineIdx, s, e] of msg.hits) {
          const list = extra.get(lineIdx) ?? []
          list.push([s, e])
          extra.set(lineIdx, list)
        }
        aiLastSpansByDisplay.set(pending.display.id, extra)
        const res = applyFrameToDisplay(
          pending.display,
          pending.imgPath,
          pending.rects,
          msg.ms ?? 0,
          extra
        )
        devLog.log(
          `[broadcast-shield] ai d${res.displayId}(hits=${msg.hits.length},blur=${res.blurred},${msg.ms ?? 0}ms)`
        )
      } catch {
        /* ignore malformed worker output */
      }
    }
  })
  proc.on('exit', () => {
    if (aiWorker === proc) {
      aiWorker = null
      aiWorkerReady = false
      aiPending.clear()
      aiInFlightDisplays.clear()
    }
  })
}

function dispatchAiFrame(
  display: Display,
  imgPath: string,
  rects: DaemonRect[],
  alreadyProtected?: boolean
): void {
  if (!rects.length) return
  if (alreadyProtected === false) return
  if (alreadyProtected !== true && !evaluateDisplayProtection(display.id, rects).protect) return
  aiLastFrameByDisplay.set(display.id, { display, imgPath, rects })
  if (!aiWorker) startAiWorker()
  if (!aiWorker || !aiWorkerReady) return
  if (aiInFlightDisplays.has(display.id)) return
  const now = Date.now()
  const lastAt = aiLastRunByDisplay.get(display.id) ?? 0
  if (now - lastAt < AI_COOLDOWN_MS) return
  const joined = rects.map((r) => r.text).join('\n')
  if (aiLastTextByDisplay.get(display.id) === joined) return
  aiLastTextByDisplay.set(display.id, joined)
  aiLastRunByDisplay.set(display.id, now)
  const id = ++aiReqSeq
  aiInFlightDisplays.add(display.id)
  aiPending.set(id, { display, imgPath, rects })
  try {
    aiWorker.stdin?.write(JSON.stringify({ id, lines: rects.map((r) => r.text) }) + '\n')
  } catch {
    aiPending.delete(id)
    aiInFlightDisplays.delete(display.id)
  }
}

function startDaemonLoop(bin: string): void {
  const proc = spawn(
    bin,
    [
      '--exclude-pid',
      String(process.pid),
      '--tmp-dir',
      tmpdir(),
      '--interval-ms',
      String(DAEMON_INTERVAL_MS)
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  )
  shieldDaemon = proc
  lastDaemonModesPayload = ''
  syncDaemonModes()
  let buf = ''
  proc.stdout.on('data', (chunk: Buffer) => {
    if (!shieldRunning) return
    buf += chunk.toString('utf-8')
    let nl = buf.indexOf('\n')
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      nl = buf.indexOf('\n')
      if (!line) continue
      try {
        const frame = JSON.parse(line) as DaemonFrame
        if (frame.skipped) continue
        const display = screen.getAllDisplays().find((d) => d.id === frame.displayId)
        if (!display) continue
        const rects = frame.rects ?? []
        const imgPath = frame.imgPath ?? ''
        lastFrameByDisplay.set(display.id, { display, imgPath, rects })
        const res = applyFrameToDisplay(
          display,
          imgPath,
          rects,
          frame.ms,
          undefined,
          frame.w,
          frame.h
        )
        dispatchAiFrame(display, imgPath, rects, res.protected)
        const now = Date.now()
        if (res.changed || now - lastLogAt >= LOG_HEARTBEAT_MS) {
          lastLogAt = now
          devLog.log(
            `[broadcast-shield] daemon d${res.displayId}(ocr=${res.ocrLines},blur=${res.blurred},${res.ms}ms)`
          )
        }
      } catch {
        /* ignore malformed line */
      }
    }
  })
  proc.on('exit', () => {
    if (shieldDaemon === proc) shieldDaemon = null
  })
}

async function scanOnce(): Promise<void> {
  if (!shieldRunning || scanInFlight) return
  scanInFlight = true
  try {
    const displays = screen.getAllDisplays()
    const activeIds = new Set(displays.map((d) => d.id))
    for (const [id, entry] of overlays.entries()) {
      if (!activeIds.has(id)) {
        if (!entry.win.isDestroyed()) entry.win.destroy()
        if (!entry.pillWin.isDestroyed()) entry.pillWin.destroy()
        overlays.delete(id)
      }
    }
    // Scan displays sequentially: concurrent mm-shot calls deadlock ScreenCaptureKit.
    const results: Awaited<ReturnType<typeof scanDisplay>>[] = []
    for (const d of displays) {
      if (!shieldRunning) break
      results.push(await scanDisplay(d))
    }
    const now = Date.now()
    if (results.some((r) => r.changed) || now - lastLogAt >= LOG_HEARTBEAT_MS) {
      lastLogAt = now
      const summary = results
        .map((r) => `d${r.displayId}(ocr=${r.ocrLines},blur=${r.blurred},${r.ms}ms)`)
        .join(' ')
      devLog.log(`[broadcast-shield] ${summary}`)
    }
  } finally {
    scanInFlight = false
    if (shieldRunning) {
      scanTimer = setTimeout(() => void scanOnce(), SCAN_PAUSE_MS)
    }
  }
}

function startObsFeed(): void {
  if (obsFeedProc || process.platform !== 'darwin') return
  const bin = helpers.resolve(OBS_FEED_BIN)
  if (!bin || !existsSync(bin)) return
  const displays = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  const target = displays.find((d) => d.id !== primary.id) ?? primary
  obsFeedDisplayId = target.id
  const proc = spawn(
    bin,
    [
      '--port',
      String(OBS_FEED_PORT),
      '--delay-ms',
      String(OBS_FEED_DELAY_MS),
      '--display-id',
      String(target.id),
      '--exclude-pid',
      String(process.pid),
      '--fps',
      '18',
      '--max-width',
      '1440'
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  )
  obsFeedProc = proc
  proc.stdout.on('data', (chunk: Buffer) => {
    const line = chunk.toString('utf-8').trim()
    if (line) devLog.log(`[broadcast-shield] obs-feed ${line}`)
  })
  proc.stderr.on('data', (chunk: Buffer) => {
    const line = chunk.toString('utf-8').trim()
    if (line) devLog.error(`[broadcast-shield] obs-feed err: ${line}`)
  })
  proc.on('exit', () => {
    if (obsFeedProc === proc) {
      obsFeedProc = null
      obsFeedDisplayId = null
    }
  })
}

function stopObsFeed(): void {
  if (!obsFeedProc) return
  try {
    obsFeedProc.stdin?.end()
    obsFeedProc.kill('SIGTERM')
  } catch {
    /* ignore */
  }
  obsFeedProc = null
  obsFeedDisplayId = null
}

function refreshAllPills(): void {
  for (const entry of overlays.values()) {
    renderPillForEntry(entry)
  }
}

export function startBroadcastShield(): void {
  if (process.platform !== 'darwin') return
  if (shieldRunning) return
  shieldRunning = true
  lastLogAt = 0
  const displays = screen.getAllDisplays()
  devLog.log(
    `[broadcast-shield] started across ${displays.length} display(s): ${displays.map((d) => `${d.id}(${d.bounds.width}x${d.bounds.height})`).join(', ')}`
  )
  for (const d of displays) ensureOverlay(d)
  pollActiveBrowserUrl()
  if (!activeUrlTimer) {
    activeUrlTimer = setInterval(pollActiveBrowserUrl, ACTIVE_URL_POLL_MS)
  }
  const daemonBin = helpers.resolve(SHIELD_BIN)
  if (daemonBin && existsSync(daemonBin)) startDaemonLoop(daemonBin)
  else void scanOnce()
}

export function stopBroadcastShield(): void {
  if (shieldRunning) devLog.log('[broadcast-shield] stopped')
  shieldRunning = false
  if (activeUrlTimer) {
    clearInterval(activeUrlTimer)
    activeUrlTimer = null
  }
  activeBrowserUrl = ''
  lastFrontBundle = ''
  lastFrameByDisplay.clear()
  if (shieldDaemon) {
    try {
      shieldDaemon.stdin?.end()
      shieldDaemon.kill('SIGTERM')
    } catch {
      /* ignore */
    }
    shieldDaemon = null
    lastDaemonModesPayload = ''
  }
  if (aiWorker) {
    try {
      aiWorker.stdin?.end()
      aiWorker.kill('SIGTERM')
    } catch {
      /* ignore */
    }
    aiWorker = null
    aiWorkerReady = false
    aiPending.clear()
    aiInFlightDisplays.clear()
    aiLastTextByDisplay.clear()
    aiLastRunByDisplay.clear()
    aiLastSpansByDisplay.clear()
    aiLastFrameByDisplay.clear()
  }
  stopObsFeed()
  if (scanTimer) {
    clearTimeout(scanTimer)
    scanTimer = null
  }
  for (const entry of overlays.values()) {
    if (!entry.win.isDestroyed()) {
      try {
        entry.win.destroy()
      } catch {
        /* ignore */
      }
    }
    if (!entry.pillWin.isDestroyed()) {
      try {
        entry.pillWin.destroy()
      } catch {
        /* ignore */
      }
    }
  }
  overlays.clear()
}

export function setBroadcastBlurStyle(style: BroadcastBlurStyle): void {
  currentBlurStyle =
    style === 'auto' || style === 'soft' || style === 'strong' || style === 'fake' ? style : 'auto'
  for (const entry of overlays.values()) {
    applyStyleToOverlay(entry, effectiveConfigForDisplay(entry.displayId).blurStyle)
  }
  refreshAllPills()
}

export function syncBroadcastShield(
  broadcastOn: boolean,
  displayShieldEnabled: boolean,
  obsEnabled = false
): void {
  const wasOn = broadcastCurrentlyOn
  broadcastCurrentlyOn = broadcastOn
  showLocalOverlays = displayShieldEnabled
  obsFeedEnabled = broadcastOn && obsEnabled
  if (wasOn && !broadcastOn && recorderAutoEnabled) {
    recorderDismissed = true
    recorderAutoEnabled = false
  }
  if (broadcastOn && (displayShieldEnabled || obsEnabled)) {
    startBroadcastShield()
    if (obsEnabled) startObsFeed()
    else stopObsFeed()
    reapplyLastFrames()
    refreshAllPills()
  } else {
    stopBroadcastShield()
  }
}

function isRecorderRunning(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-axo', 'comm'], { timeout: 1_500 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(false)
        return
      }
      resolve(RECORDER_PATTERNS.some((re) => re.test(stdout)))
    })
  })
}

async function pollRecorders(): Promise<void> {
  const running = await isRecorderRunning()
  if (running) {
    if (!broadcastCurrentlyOn && !recorderDismissed && recorderCallback) {
      recorderAutoEnabled = true
      recorderCallback(true)
    }
  } else {
    recorderDismissed = false
    if (recorderAutoEnabled && broadcastCurrentlyOn && recorderCallback) {
      recorderAutoEnabled = false
      recorderCallback(false)
    }
  }
}

export function syncBroadcastAutoDetect(enabled: boolean, onToggle: (on: boolean) => void): void {
  recorderCallback = onToggle
  if (recorderTimer) {
    clearInterval(recorderTimer)
    recorderTimer = null
  }
  if (!enabled || process.platform !== 'darwin') {
    recorderAutoEnabled = false
    recorderDismissed = false
    return
  }
  void pollRecorders()
  recorderTimer = setInterval(() => void pollRecorders(), RECORDER_POLL_MS)
}
