import { useSyncExternalStore } from 'react'
import type { SharedLookPayload } from '../../shared/types'
import techguyverAvatar from './assets/techguyver-avatar.jpg'

export type StreamerPlatform = 'ig' | 'x' | 'youtube' | 'tiktok' | 'twitch' | 'web'
export type RecordingFrame = 'off' | '16:9' | '9:16'
export type WebcamCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
export type BroadcastStyle = 'canvas' | 'broadcast' | 'telemetry' | 'hype'
export type StreamerScale = 'compact' | 'bold' | 'cinema'
export type StudioBackdrop = 'obsidian' | 'terracotta' | 'midnight' | 'kyoto' | 'sunset' | 'paper'
export type WebcamShape = 'circle' | 'squircle' | 'card'

export interface StreamerConfig {
  enabled: boolean
  style: BroadcastStyle
  scale: StreamerScale
  backdrop: StudioBackdrop
  redactSecrets: boolean
  hideProjects: boolean
  cameraZoom: boolean
  spotlightPane: boolean
  handle: string
  avatarUrl: string
  platform: StreamerPlatform
  tagline: string
  liveBadge: boolean
  showBrand: boolean
  voiceHotkeyHud: boolean
  frame: RecordingFrame
  webcam: boolean
  webcamCorner: WebcamCorner
  webcamShape: WebcamShape
  goal: string
  goalStartedAt: number | null
  shipCount: number
  showShipCounter: boolean
  ctaLabel: string
  ctaUrl: string
  ctaQr: boolean
}

export interface StreamerHudEvent {
  id: number
  kind: 'voice' | 'hotkey' | 'hype'
  text: string
  at: number
}

export const BROADCAST_STYLES: readonly { id: BroadcastStyle; label: string; hint: string }[] = [
  { id: 'canvas', label: 'Studio Canvas', hint: 'Frames the whole app with big title & badge outside - zero overlap' },
  { id: 'broadcast', label: 'Lower-Third', hint: 'Bold ESPN/Keynote broadcast bar across the bottom' },
  { id: 'telemetry', label: 'Pit Wall', hint: 'Live multi-agent status deck + mission telemetry' },
  { id: 'hype', label: 'Hype / Reels', hint: 'Giant viral captions, 3D keycaps, and celebration bursts' }
]

export const STREAMER_SCALES: readonly { id: StreamerScale; label: string }[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'bold', label: 'Bold' },
  { id: 'cinema', label: 'Cinema' }
]

export const STUDIO_BACKDROPS: readonly { id: StudioBackdrop; label: string }[] = [
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'terracotta', label: 'Terracotta' },
  { id: 'midnight', label: 'Midnight' },
  { id: 'kyoto', label: 'Kyoto' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'paper', label: 'Paper' }
]

export const WEBCAM_SHAPES: readonly { id: WebcamShape; label: string }[] = [
  { id: 'circle', label: 'Circle' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'card', label: 'Card' }
]

export const STREAMER_PLATFORMS: readonly { id: StreamerPlatform; label: string; prefix: string }[] = [
  { id: 'ig', label: 'IG', prefix: '@' },
  { id: 'x', label: 'X', prefix: '@' },
  { id: 'youtube', label: 'YouTube', prefix: '@' },
  { id: 'tiktok', label: 'TikTok', prefix: '@' },
  { id: 'twitch', label: 'Twitch', prefix: '' },
  { id: 'web', label: 'Web', prefix: '' }
]

export const RECORDING_FRAMES: readonly { id: RecordingFrame; label: string }[] = [
  { id: 'off', label: 'Full' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' }
]

export const WEBCAM_CORNERS: readonly WebcamCorner[] = [
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left'
]

export const DEFAULT_STREAMER_CONFIG: StreamerConfig = {
  enabled: false,
  style: 'canvas',
  scale: 'bold',
  backdrop: 'obsidian',
  redactSecrets: true,
  hideProjects: false,
  cameraZoom: true,
  spotlightPane: false,
  handle: '',
  avatarUrl: '',
  platform: 'x',
  tagline: 'Building in public',
  liveBadge: true,
  showBrand: true,
  voiceHotkeyHud: true,
  frame: 'off',
  webcam: false,
  webcamCorner: 'bottom-right',
  webcamShape: 'squircle',
  goal: '',
  goalStartedAt: null,
  shipCount: 0,
  showShipCounter: true,
  ctaLabel: '',
  ctaUrl: 'https://getmightymouse.com',
  ctaQr: false
}

const STREAMER_KEY = 'mm-streamer-mode'
const BROADCAST_MODE_KEY = 'mm-broadcast-mode'
const LOCKED_PANES_KEY = 'mm-streamer-locked-panes'
const PLATFORM_IDS = new Set<string>(STREAMER_PLATFORMS.map((p) => p.id))
const FRAME_IDS = new Set<string>(RECORDING_FRAMES.map((f) => f.id))
const CORNER_IDS = new Set<string>(WEBCAM_CORNERS)
const STYLE_IDS = new Set<string>(BROADCAST_STYLES.map((s) => s.id))
const SCALE_IDS = new Set<string>(STREAMER_SCALES.map((s) => s.id))
const BACKDROP_IDS = new Set<string>(STUDIO_BACKDROPS.map((b) => b.id))
const WEBCAM_SHAPE_IDS = new Set<string>(WEBCAM_SHAPES.map((w) => w.id))

const listeners = new Set<() => void>()
const redactedCountListeners = new Set<() => void>()
const notify = (): void => {
  listeners.forEach((fn) => fn())
  redactedCountListeners.forEach((fn) => fn())
}
const notifyRedactedCount = (): void => redactedCountListeners.forEach((fn) => fn())

export function subscribeStreamer(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function subscribeRedactedCount(fn: () => void): () => void {
  redactedCountListeners.add(fn)
  return () => redactedCountListeners.delete(fn)
}

function parseConfig(raw: string | null): StreamerConfig {
  if (!raw) return { ...DEFAULT_STREAMER_CONFIG }
  try {
    const p = JSON.parse(raw) as Record<string, unknown>
    if (!p || typeof p !== 'object') return { ...DEFAULT_STREAMER_CONFIG }
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_STREAMER_CONFIG.enabled,
      style: typeof p.style === 'string' && STYLE_IDS.has(p.style) ? (p.style as BroadcastStyle) : DEFAULT_STREAMER_CONFIG.style,
      scale: typeof p.scale === 'string' && SCALE_IDS.has(p.scale) ? (p.scale as StreamerScale) : DEFAULT_STREAMER_CONFIG.scale,
      backdrop: typeof p.backdrop === 'string' && BACKDROP_IDS.has(p.backdrop) ? (p.backdrop as StudioBackdrop) : DEFAULT_STREAMER_CONFIG.backdrop,
      redactSecrets: typeof p.redactSecrets === 'boolean' ? p.redactSecrets : DEFAULT_STREAMER_CONFIG.redactSecrets,
      hideProjects: typeof p.hideProjects === 'boolean' ? p.hideProjects : DEFAULT_STREAMER_CONFIG.hideProjects,
      cameraZoom: typeof p.cameraZoom === 'boolean' ? p.cameraZoom : DEFAULT_STREAMER_CONFIG.cameraZoom,
      spotlightPane: typeof p.spotlightPane === 'boolean' ? p.spotlightPane : DEFAULT_STREAMER_CONFIG.spotlightPane,
      handle: typeof p.handle === 'string' ? p.handle.slice(0, 40) : DEFAULT_STREAMER_CONFIG.handle,
      avatarUrl: typeof p.avatarUrl === 'string' ? p.avatarUrl.slice(0, 200_000) : DEFAULT_STREAMER_CONFIG.avatarUrl,
      platform: typeof p.platform === 'string' && PLATFORM_IDS.has(p.platform) ? (p.platform as StreamerPlatform) : DEFAULT_STREAMER_CONFIG.platform,
      tagline: typeof p.tagline === 'string' ? p.tagline.slice(0, 64) : DEFAULT_STREAMER_CONFIG.tagline,
      liveBadge: typeof p.liveBadge === 'boolean' ? p.liveBadge : DEFAULT_STREAMER_CONFIG.liveBadge,
      showBrand: typeof p.showBrand === 'boolean' ? p.showBrand : DEFAULT_STREAMER_CONFIG.showBrand,
      voiceHotkeyHud: typeof p.voiceHotkeyHud === 'boolean' ? p.voiceHotkeyHud : DEFAULT_STREAMER_CONFIG.voiceHotkeyHud,
      frame: typeof p.frame === 'string' && FRAME_IDS.has(p.frame) ? (p.frame as RecordingFrame) : DEFAULT_STREAMER_CONFIG.frame,
      webcam: typeof p.webcam === 'boolean' ? p.webcam : DEFAULT_STREAMER_CONFIG.webcam,
      webcamCorner: typeof p.webcamCorner === 'string' && CORNER_IDS.has(p.webcamCorner) ? (p.webcamCorner as WebcamCorner) : DEFAULT_STREAMER_CONFIG.webcamCorner,
      webcamShape: typeof p.webcamShape === 'string' && WEBCAM_SHAPE_IDS.has(p.webcamShape) ? (p.webcamShape as WebcamShape) : DEFAULT_STREAMER_CONFIG.webcamShape,
      goal: typeof p.goal === 'string' ? p.goal.slice(0, 80) : DEFAULT_STREAMER_CONFIG.goal,
      goalStartedAt: typeof p.goalStartedAt === 'number' && Number.isFinite(p.goalStartedAt) ? p.goalStartedAt : null,
      shipCount: typeof p.shipCount === 'number' && Number.isFinite(p.shipCount) ? Math.max(0, Math.floor(p.shipCount)) : DEFAULT_STREAMER_CONFIG.shipCount,
      showShipCounter: typeof p.showShipCounter === 'boolean' ? p.showShipCounter : DEFAULT_STREAMER_CONFIG.showShipCounter,
      ctaLabel: typeof p.ctaLabel === 'string' ? p.ctaLabel.slice(0, 48) : DEFAULT_STREAMER_CONFIG.ctaLabel,
      ctaUrl: typeof p.ctaUrl === 'string' ? p.ctaUrl.slice(0, 160) : DEFAULT_STREAMER_CONFIG.ctaUrl,
      ctaQr: typeof p.ctaQr === 'boolean' ? p.ctaQr : DEFAULT_STREAMER_CONFIG.ctaQr
    }
  } catch {
    return { ...DEFAULT_STREAMER_CONFIG }
  }
}

function parseLockedPanes(raw: string | null): ReadonlySet<string> {
  if (!raw) return new Set()
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((k): k is string => typeof k === 'string'))
  } catch {
    return new Set()
  }
}

const safeGet = (store: 'local' | 'session', key: string): string | null => {
  try {
    const s = store === 'local' ? (typeof localStorage !== 'undefined' ? localStorage : null) : typeof sessionStorage !== 'undefined' ? sessionStorage : null
    return s?.getItem(key) ?? null
  } catch {
    return null
  }
}

const safeSet = (store: 'local' | 'session', key: string, value: string): void => {
  try {
    const s = store === 'local' ? (typeof localStorage !== 'undefined' ? localStorage : null) : typeof sessionStorage !== 'undefined' ? sessionStorage : null
    s?.setItem(key, value)
  } catch {
    /* ignore */
  }
}

let config: StreamerConfig = parseConfig(safeGet('local', STREAMER_KEY))
let broadcastMode: boolean = safeGet('local', BROADCAST_MODE_KEY) === '1'
let previewConfig: StreamerConfig | null = null
let curtain = false
let lockedPanes: ReadonlySet<string> = parseLockedPanes(safeGet('session', LOCKED_PANES_KEY))
let hudEvent: StreamerHudEvent | null = null
let hudSeq = 0
const redactedSamples = new Set<string>()
let redactedNotifyQueued = false

const activeConfig = (): StreamerConfig => previewConfig ?? config

function syncDom(): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const c = activeConfig()
  const on = c.enabled
  root.dataset.streamerMode = on ? 'on' : 'off'
  root.dataset.streamerStyle = on ? c.style : 'off'
  root.dataset.streamerScale = on ? c.scale : 'bold'
  root.dataset.streamerBackdrop = on ? c.backdrop : 'obsidian'
  root.dataset.streamerZoom = on && c.cameraZoom ? 'on' : 'off'
  root.dataset.streamerHideProjects = on && c.hideProjects ? 'on' : 'off'
  root.dataset.streamerSpotlight = on && c.spotlightPane ? 'on' : 'off'
  root.dataset.streamerFrame = on ? c.frame : 'off'
  root.dataset.streamerCurtain = curtain ? 'on' : 'off'
  root.dataset.broadcastMode = broadcastMode || (on && c.redactSecrets) ? 'on' : 'off'
}

syncDom()

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === STREAMER_KEY) {
      config = parseConfig(e.newValue)
      syncDom()
      notify()
    } else if (e.key === BROADCAST_MODE_KEY) {
      broadcastMode = e.newValue === '1'
      syncDom()
      notify()
    }
  })
  const api = (window as {
    api?: {
      settingsGetBroadcastMode?: () => Promise<boolean>
      onBroadcastModeChanged?: (cb: (on: boolean) => void) => () => void
    }
  }).api
  if (typeof api?.settingsGetBroadcastMode === 'function') {
    void api.settingsGetBroadcastMode().then((on) => {
      if (typeof on !== 'boolean' || on === broadcastMode) return
      broadcastMode = on
      safeSet('local', BROADCAST_MODE_KEY, on ? '1' : '0')
      syncDom()
      notify()
    })
  }
  if (typeof api?.onBroadcastModeChanged === 'function') {
    api.onBroadcastModeChanged((on) => {
      if (typeof on !== 'boolean' || on === broadcastMode) return
      broadcastMode = on
      safeSet('local', BROADCAST_MODE_KEY, on ? '1' : '0')
      syncDom()
      notify()
    })
  }
}

export const getStreamerConfig = (): StreamerConfig => activeConfig()
export const getCommittedStreamerConfig = (): StreamerConfig => config
export const getBroadcastMode = (): boolean => broadcastMode
export const getStreamerCurtain = (): boolean => curtain
export const getLockedPanes = (): ReadonlySet<string> => lockedPanes
export const isPanePrivate = (key: string): boolean => lockedPanes.has(key)
export const getStreamerHudEvent = (): StreamerHudEvent | null => hudEvent
export const isSecretRedactionOn = (): boolean => broadcastMode || (activeConfig().enabled && activeConfig().redactSecrets)
export const getRedactedSecretCount = (): number => redactedSamples.size

export function previewStreamerConfig(patch: Partial<StreamerConfig>): void {
  previewConfig = { ...config, ...patch }
  syncDom()
  notify()
}

export function revertStreamerPreview(): void {
  if (!previewConfig) return
  previewConfig = null
  syncDom()
  notify()
}

function recordRedactedSecret(match: string): void {
  const key = match.slice(0, 24)
  if (redactedSamples.has(key) || redactedSamples.size >= 99) return
  redactedSamples.add(key)
  if (!redactedNotifyQueued) {
    redactedNotifyQueued = true
    queueMicrotask(() => {
      redactedNotifyQueued = false
      notifyRedactedCount()
    })
  }
}

export function patchStreamerConfig(patch: Partial<StreamerConfig>): void {
  const nextGoal = patch.goal !== undefined ? patch.goal : config.goal
  let goalStartedAt = patch.goalStartedAt !== undefined ? patch.goalStartedAt : config.goalStartedAt
  if (patch.goal !== undefined && nextGoal.trim() && !config.goal.trim() && goalStartedAt === null) {
    goalStartedAt = Date.now()
  } else if (patch.goal !== undefined && !nextGoal.trim()) {
    goalStartedAt = null
  }
  previewConfig = null
  config = { ...config, ...patch, goalStartedAt }
  safeSet('local', STREAMER_KEY, JSON.stringify(config))
  syncDom()
  notify()
}

export function setStreamerEnabled(on: boolean): void {
  patchStreamerConfig({ enabled: on })
}

export function setBroadcastMode(on: boolean): void {
  const next = Boolean(on)
  broadcastMode = next
  safeSet('local', BROADCAST_MODE_KEY, next ? '1' : '0')
  syncDom()
  notify()
  const api = (typeof window !== 'undefined'
    ? (window as { api?: { settingsSetBroadcastMode?: (v: boolean) => Promise<boolean> } }).api
    : undefined)
  if (typeof api?.settingsSetBroadcastMode === 'function') {
    void api.settingsSetBroadcastMode(next)
  }
}

export function toggleBroadcastMode(): void {
  setBroadcastMode(!broadcastMode)
}

export function toggleStreamerMode(): void {
  setStreamerEnabled(!config.enabled)
}

export function setStreamerCurtain(on: boolean): void {
  if (curtain === on) return
  curtain = on
  syncDom()
  notify()
}

export function toggleStreamerCurtain(): void {
  setStreamerCurtain(!curtain)
}

export function togglePanePrivacy(key: string): void {
  const next = new Set(lockedPanes)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  lockedPanes = next
  safeSet('session', LOCKED_PANES_KEY, JSON.stringify([...next]))
  notify()
}

export function pushStreamerHud(kind: StreamerHudEvent['kind'], text: string): void {
  const clean = text.trim()
  if (!clean || !config.enabled) return
  if (kind !== 'hype' && !config.voiceHotkeyHud) return
  hudSeq += 1
  hudEvent = { id: hudSeq, kind, text: clean.slice(0, 120), at: Date.now() }
  notify()
}

export function triggerShippedBurst(message?: string): void {
  const nextCount = config.shipCount + 1
  patchStreamerConfig({ shipCount: nextCount, enabled: true })
  pushStreamerHud('hype', message?.trim() || `SHIPPED #${nextCount}`)
}

export function clearStreamerHud(id?: number): void {
  if (!hudEvent || (id !== undefined && hudEvent.id !== id)) return
  hudEvent = null
  notify()
}

export function cycleWebcamCorner(): void {
  const idx = WEBCAM_CORNERS.indexOf(config.webcamCorner)
  const next = WEBCAM_CORNERS[(idx + 1) % WEBCAM_CORNERS.length]
  patchStreamerConfig({ webcamCorner: next })
}

export function resetGoalTimer(): void {
  patchStreamerConfig({ goalStartedAt: config.goal.trim() ? Date.now() : null })
}

export function formatStreamerHandle(handle: string, platform: StreamerPlatform): string {
  const clean = handle.trim()
  if (!clean) return ''
  const entry = STREAMER_PLATFORMS.find((p) => p.id === platform)
  if (!entry?.prefix) return clean
  return clean.startsWith(entry.prefix) ? clean : `${entry.prefix}${clean}`
}

const UNAVATAR_PROVIDER: Record<StreamerPlatform, string | null> = {
  x: 'x',
  ig: null,
  youtube: 'youtube',
  tiktok: 'tiktok',
  twitch: 'twitch',
  web: null
}

export function resolveStreamerAvatars(config: Pick<StreamerConfig, 'avatarUrl' | 'handle' | 'platform'>): string[] {
  const custom = config.avatarUrl.trim()
  if (custom) return [custom]
  const raw = config.handle.trim().replace(/^@+/, '')
  if (!raw) return []
  const urls: string[] = []
  if (raw.toLowerCase() === 'techguyver') urls.push(techguyverAvatar)
  const enc = encodeURIComponent(raw)
  const provider = UNAVATAR_PROVIDER[config.platform]
  if (provider) urls.push(`https://unavatar.io/${provider}/${enc}?fallback=false`)
  const xUrl = `https://unavatar.io/x/${enc}?fallback=false`
  if (!urls.includes(xUrl)) urls.push(xUrl)
  urls.push(`https://unavatar.io/${enc}`)
  return urls
}

const HOME_PATH_RE = /\/(?:Users|home)\/[A-Za-z0-9._-]+/g
const DEEP_HOME_PATH_RE = /(~\/)(?:[A-Za-z0-9._@%+~-]+\/)+([A-Za-z0-9._@%+~-]+\/[A-Za-z0-9._@%+~-]+)/g
const DEEP_VOL_PATH_RE = /(\/(?:Volumes|private)\/)(?:[A-Za-z0-9._@%+~-]+\/)+([A-Za-z0-9._@%+~-]+\/[A-Za-z0-9._@%+~-]+)/g
const ABS_LOCAL_PATH_RE =
  /(?<![A-Za-z0-9._~-])(\/(?:Users|home|Volumes|private)\/)(?:[A-Za-z0-9._@%+~-]+\/)*[A-Za-z0-9._@%+~-]+(?=\/[A-Za-z0-9._@%+~-]+\/[A-Za-z0-9._@%+~-]+)/g
const HOME_USER_RE = /(?<![A-Za-z0-9._~-])(\/(?:Users|home|Volumes)\/)[A-Za-z0-9._@%+~-]+/g
const TILDE_LOCAL_PATH_RE =
  /(?<![A-Za-z0-9._~-])(~\/)(?:[A-Za-z0-9._@%+~-]+\/)*[A-Za-z0-9._@%+~-]+(?=\/[A-Za-z0-9._@%+~-]+\/[A-Za-z0-9._@%+~-]+)/g
const SECRET_TOKEN_RE = /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[bpas]-[A-Za-z0-9-]{12,}|AIza[0-9A-Za-z_-]{20,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|whsec_[A-Za-z0-9]{16,}|sb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}|sbp_[A-Za-z0-9]{20,})\b/g
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
const ENV_ASSIGN_RE = /\b((?:[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|DSN|AUTH|CREDENTIAL|PRIVATE)|PASSWORD|SECRET|TOKEN)[A-Z0-9_]*\s*[=:]\s*)(['"]?)([^\s'"`•]{4,})\2/g
const JSON_SECRET_RE = /(["'][\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)[\w-]*["']\s*:\s*)(["'])([^"'\n•]{4,})\2/gi
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
const NAME_BEFORE_EMAIL_RE =
  /(?<=^|[\s│|\u2014\u2013\-:,;])[A-Z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}(?=\s*[(<]\s*[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b)/g
const HANDLE_AFTER_EMAIL_RE =
  /(?<=[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\s*[/,|]\s*)@[A-Za-z0-9._-]{2,}\b/g
const PERSON_FIELD_RE =
  /(["']?(?:full[_-]?name|customer[_-]?name|user[_-]?name|contact[_-]?name|display[_-]?name|first[_-]?name|last[_-]?name|sender[_-]?name|recipient[_-]?name)["']?\s*[=:]\s*)(["']?)([A-Za-z][A-Za-z .'-]{1,40})\2/gi
const IPV4_RE = /(?<![\d.vV])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])/g
const SAFE_IPS = new Set(['127.0.0.1', '0.0.0.0'])
const HOSTED_APP_URL_RE =
  /\b(https?:\/\/[A-Za-z0-9-]+)\.(?:[A-Za-z0-9-]+\.)*(?:workers\.dev|pages\.dev|vercel\.app|netlify\.app|fly\.dev|railway\.app|onrender\.com)(?::\d+)?(?:\/[^\s'"`<>)]*)?/gi
const TUNNEL_HOST_RE =
  /\b(https?:\/\/)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?=\.(?:supabase\.co|trycloudflare\.com|ngrok(?:-free)?\.app|ngrok\.io|loca\.lt|ts\.net|r2\.dev)\b)/gi
const URL_PATH_RE = /(\bhttps?:\/\/[A-Za-z0-9.-]+(?::\d+)?)(\/[^\s'"`<>)]+|[?#][^\s'"`<>)]+)/gi
const URL_DEEP_PATH_RE = /(\bhttps?:\/\/[A-Za-z0-9.-]+(?::\d+)?)\/[^\s'"`<>)?#/]+\/[^\s'"`<>)]+/gi
const URL_QUERY_RE = /(\bhttps?:\/\/[^\s'"`<>)?#]+)([?#][^\s'"`<>)]+)/gi

export function redactForStream(text: string): string {
  if (!text) return text
  return text
    .replace(HOME_PATH_RE, '~')
    .replace(DEEP_HOME_PATH_RE, '$1…/$2')
    .replace(DEEP_VOL_PATH_RE, '$1…/$2')
    .replace(JWT_RE, (m) => {
      recordRedactedSecret(m)
      return '•••.•••.•••'
    })
    .replace(SECRET_TOKEN_RE, (m) => {
      recordRedactedSecret(m)
      return '••••••••••••'
    })
    .replace(BEARER_RE, (m, prefix: string) => {
      recordRedactedSecret(m)
      return `${prefix}••••••••`
    })
    .replace(ENV_ASSIGN_RE, (m, prefix: string, quote: string) => {
      recordRedactedSecret(m)
      return `${prefix}${quote}••••••••${quote}`
    })
    .replace(JSON_SECRET_RE, (m, prefix: string, quote: string) => {
      recordRedactedSecret(m)
      return `${prefix}${quote}••••••••${quote}`
    })
    .replace(PERSON_FIELD_RE, (m, prefix: string, quote: string) => {
      recordRedactedSecret(m)
      return `${prefix}${quote}••••••••${quote}`
    })
    .replace(HOSTED_APP_URL_RE, (m, app: string) => {
      recordRedactedSecret(m)
      return `${app}.••••••••`
    })
    .replace(TUNNEL_HOST_RE, (m, scheme: string) => {
      recordRedactedSecret(m)
      return `${scheme}••••`
    })
    .replace(URL_DEEP_PATH_RE, (m, origin: string) => {
      recordRedactedSecret(m)
      return `${origin}/••••••••`
    })
    .replace(URL_QUERY_RE, (m, base: string) => {
      recordRedactedSecret(m)
      return `${base}?••••••••`
    })
    .replace(NAME_BEFORE_EMAIL_RE, (m) => {
      recordRedactedSecret(m)
      return '••••••'
    })
    .replace(HANDLE_AFTER_EMAIL_RE, (m) => {
      recordRedactedSecret(m)
      return '@••••••'
    })
    .replace(EMAIL_RE, (m) => {
      recordRedactedSecret(m)
      return '•••@•••'
    })
    .replace(IPV4_RE, (m) => {
      if (SAFE_IPS.has(m)) return m
      recordRedactedSecret(m)
      return '•••.•••.•••.•••'
    })
}

const SENSITIVE_PLACE_HOST_RE =
  /(?:^|\.)(?:mail\.google\.com|gmail\.com|superhuman\.com|mail\.zoho\.com|web\.whatsapp\.com|app\.slack\.com|dashboard\.stripe\.com|supabase\.co|supabase\.com|dash\.cloudflare\.com|vercel\.com|wise\.com|appstoreconnect\.apple\.com|admin\.shopify\.com|adsmanager\.facebook\.com|business\.facebook\.com|console\.cloud\.google\.com|workers\.dev|pages\.dev|trycloudflare\.com|ngrok(?:-free)?\.app|ngrok\.io|loca\.lt|ts\.net|r2\.dev|localhost)$/i
const SENSITIVE_PLACE_TEXT_RE =
  /(?:x\.com\/messages|master-inbox|nimbus|frontdoor|comment-dm|acme-operator|showandtell-portal|-admin\b|-inquiries\b|-emails\b|\b(?:activate account|reset password|verify your email|magic link|billing|invoice)\b)/i

export function isSensitiveBrowserPlace(url: string, title = ''): boolean {
  const combined = `${url} ${title}`
  if (SENSITIVE_PLACE_TEXT_RE.test(combined)) return true
  try {
    const u = new URL(url)
    if (SENSITIVE_PLACE_HOST_RE.test(u.hostname) || u.hostname === '127.0.0.1') return true
    if (u.search && /[?&](?:token|key|secret|code|auth|session|email|sig)=/i.test(u.search)) return true
  } catch {
    if (SENSITIVE_PLACE_HOST_RE.test(url)) return true
  }
  return EMAIL_RE.test(combined) || SECRET_TOKEN_RE.test(combined) || JWT_RE.test(combined)
}

export function useStreamText(text: string): string {
  return useSyncExternalStore(subscribeStreamer, isSecretRedactionOn, isSecretRedactionOn) ? redactForStream(text) : text
}

function secretRanges(text: string): [number, number][] {
  const whole = [JWT_RE, SECRET_TOKEN_RE, NAME_BEFORE_EMAIL_RE, HANDLE_AFTER_EMAIL_RE, EMAIL_RE].flatMap((re) =>
    [...text.matchAll(re)].map((m): [number, number] => [m.index, m.index + m[0].length])
  )
  const named = [
    BEARER_RE,
    ENV_ASSIGN_RE,
    JSON_SECRET_RE,
    PERSON_FIELD_RE,
    HOSTED_APP_URL_RE,
    TUNNEL_HOST_RE,
    URL_PATH_RE,
    ABS_LOCAL_PATH_RE,
    HOME_USER_RE,
    TILDE_LOCAL_PATH_RE
  ].flatMap((re) =>
    [...text.matchAll(re)].map((m): [number, number] => [m.index + m[1].length, m.index + m[0].length])
  )
  const ips = [...text.matchAll(IPV4_RE)]
    .filter((m) => !SAFE_IPS.has(m[0]))
    .map((m): [number, number] => [m.index, m.index + m[0].length])
  return [...whole, ...named, ...ips]
}

const WRAP_SLACK_COLS = 8
const KEY_CHAR = /[A-Za-z0-9_.+/=-]/

function maskLines(lines: readonly string[], joinWraps: (line: string, next: string) => boolean): string[] {
  const parts: { at: number; line: number; col: number; text: string }[] = []
  let flat = ''
  let indent = 0
  lines.forEach((line, i) => {
    const next = lines[i + 1] ?? ''
    const joins = joinWraps(line, next)
    const text = joins ? line.slice(indent).replace(/[\s│]+$/, '') : line.slice(indent)
    parts.push({ at: flat.length, line: i, col: indent, text })
    flat += joins ? text : `${text}\n`
    indent = joins ? /^[\s│]*/.exec(next)![0].length : 0
  })
  const out = [...lines]
  for (const [from, to] of secretRanges(flat)) {
    recordRedactedSecret(flat.slice(from, to))
    for (const p of parts) {
      const a = Math.max(from, p.at)
      const b = Math.min(to, p.at + p.text.length)
      if (a >= b) continue
      const start = p.col + a - p.at
      const end = p.col + b - p.at
      out[p.line] = out[p.line].slice(0, start) + '•'.repeat(end - start) + out[p.line].slice(end)
    }
  }
  return out
}

function collectRanges(
  lines: readonly string[],
  joinWraps: (line: string, next: string) => boolean
): [number, number][][] {
  const parts: { at: number; line: number; col: number; text: string }[] = []
  let flat = ''
  let indent = 0
  lines.forEach((line, i) => {
    const next = lines[i + 1] ?? ''
    const joins = joinWraps(line, next)
    const text = joins ? line.slice(indent).replace(/[\s│]+$/, '') : line.slice(indent)
    parts.push({ at: flat.length, line: i, col: indent, text })
    flat += joins ? text : `${text}\n`
    indent = joins ? /^[\s│]*/.exec(next)![0].length : 0
  })
  const perLine: [number, number][][] = lines.map(() => [])
  for (const [from, to] of secretRanges(flat)) {
    recordRedactedSecret(flat.slice(from, to))
    for (const p of parts) {
      const a = Math.max(from, p.at)
      const b = Math.min(to, p.at + p.text.length)
      if (a >= b) continue
      perLine[p.line].push([p.col + a - p.at, p.col + b - p.at])
    }
  }
  return perLine
}

const CELL_NAME_RE = /^[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}$/
const CELL_HEADER_STOP = /^(?:user|name|person|contact|sender|recipient|from|to|status|who|email|company|lead|customer|editor|author)$/i

function tableCellSpan(line: string, col: number): [number, number] | null {
  let left = -1
  for (let i = Math.min(col, line.length - 1); i >= 0; i--) {
    if (line[i] === '|' || line[i] === '│') {
      left = i
      break
    }
  }
  if (left < 0) return null
  let right = line.length
  for (let i = left + 1; i < line.length; i++) {
    if (line[i] === '|' || line[i] === '│') {
      right = i
      break
    }
  }
  return [left + 1, right]
}

const LINE_SECRET_CACHE = new Map<string, [number, number][]>()
const LINE_SECRET_CACHE_MAX = 4000

function cachedLineSecretRanges(line: string): [number, number][] {
  if (line.length < 4) return []
  const hit = LINE_SECRET_CACHE.get(line)
  if (hit !== undefined) return hit
  const ranges = secretRanges(line)
  if (LINE_SECRET_CACHE.size >= LINE_SECRET_CACHE_MAX) {
    LINE_SECRET_CACHE.clear()
  }
  LINE_SECRET_CACHE.set(line, ranges)
  return ranges
}

function addWrappedTableNames(lines: readonly string[], ranges: [number, number][][]): void {
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line.includes('@')) continue
    for (const m of line.matchAll(EMAIL_RE)) {
      const cell = tableCellSpan(line, m.index)
      if (!cell) continue
      const prev = lines[i - 1]
      const prevCell = tableCellSpan(prev, cell[0])
      if (!prevCell) continue
      const slice = prev.slice(prevCell[0], prevCell[1])
      const trimmed = slice.trim()
      if (!trimmed || CELL_HEADER_STOP.test(trimmed) || !CELL_NAME_RE.test(trimmed)) continue
      const lead = slice.indexOf(trimmed)
      const start = prevCell[0] + lead
      const end = start + trimmed.length
      recordRedactedSecret(trimmed)
      ranges[i - 1].push([start, end])
    }
  }
}

export function screenSecretRanges(lines: readonly string[], cols: number): [number, number][][] {
  const wraps = (line: string, next: string): boolean => {
    const end = line.replace(/[\s│]+$/, '')
    return end.length >= cols - WRAP_SLACK_COLS && KEY_CHAR.test(end.slice(-1)) && KEY_CHAR.test(next.replace(/^[\s│]*/, '').slice(0, 1))
  }
  const combined: [number, number][][] = new Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const hits = cachedLineSecretRanges(line)
    if (hits.length === 0) {
      combined[i] = []
    } else {
      const copy: [number, number][] = new Array(hits.length)
      for (let j = 0; j < hits.length; j++) {
        const h = hits[j]
        recordRedactedSecret(line.slice(h[0], h[1]))
        copy[j] = [h[0], h[1]]
      }
      combined[i] = copy
    }
  }
  let i = 0
  while (i < lines.length - 1) {
    if (!wraps(lines[i], lines[i + 1])) {
      i++
      continue
    }
    let endIdx = i + 1
    while (endIdx < lines.length - 1 && wraps(lines[endIdx], lines[endIdx + 1])) {
      endIdx++
    }
    const slice = lines.slice(i, endIdx + 1)
    const wrapped = collectRanges(slice, wraps)
    for (let k = 0; k < wrapped.length; k++) {
      if (wrapped[k].length) combined[i + k].push(...wrapped[k])
    }
    i = endIdx + 1
  }
  addWrappedTableNames(lines, combined)
  for (let r = 0; r < combined.length; r++) {
    const row = combined[r]
    if (row.length <= 1) continue
    row.sort((x, y) => x[0] - y[0])
    const out: [number, number][] = []
    for (const [s, e] of row) {
      const prev = out[out.length - 1]
      if (prev && s <= prev[1]) prev[1] = Math.max(prev[1], e)
      else out.push([s, e])
    }
    combined[r] = out
  }
  return combined
}

/** Same length per line as given, so colours, links and the cursor still line up. */
export function maskScreenSecrets(lines: readonly string[], cols: number): string[] {
  const wraps = (line: string, next: string): boolean => {
    const end = line.replace(/[\s│]+$/, '')
    return end.length >= cols - WRAP_SLACK_COLS && KEY_CHAR.test(end.slice(-1)) && KEY_CHAR.test(next.replace(/^[\s│]*/, '').slice(0, 1))
  }
  return maskLines(maskLines(lines, wraps), () => false)
}

export interface StreamerLookExtras {
  streamer?: boolean
  handle?: string
  platform?: StreamerPlatform
  tagline?: string
  frame?: RecordingFrame
  liveBadge?: boolean
  goal?: string
  ctaLabel?: string
  ctaUrl?: string
  ctaQr?: boolean
}

export function streamerShareParams(c: StreamerConfig = config): Record<string, string> {
  if (!c.enabled) return {}
  const out: Record<string, string> = { streamer: '1', style: c.style, scale: c.scale, backdrop: c.backdrop }
  if (c.handle.trim()) out.handle = c.handle.trim().slice(0, 40)
  if (c.platform !== 'x') out.platform = c.platform
  if (c.tagline.trim()) out.tagline = c.tagline.trim().slice(0, 64)
  if (c.frame !== 'off') out.frame = c.frame
  if (c.liveBadge) out.live = '1'
  if (c.spotlightPane) out.spotlight = '1'
  if (c.goal.trim()) out.goal = c.goal.trim().slice(0, 80)
  if (c.ctaLabel.trim()) out.cta = c.ctaLabel.trim().slice(0, 48)
  if (c.ctaUrl.trim() && c.ctaUrl.trim() !== DEFAULT_STREAMER_CONFIG.ctaUrl) out.ctaUrl = c.ctaUrl.trim().slice(0, 160)
  if (c.ctaQr) out.qr = '1'
  return out
}

export function applySharedStreamerExtras(payload: SharedLookPayload): void {
  const p = payload as SharedLookPayload & {
    streamer?: boolean | string
    style?: string
    scale?: string
    backdrop?: string
    handle?: string
    platform?: string
    tagline?: string
    frame?: string
    live?: boolean | string
    spotlight?: boolean | string
    goal?: string
    cta?: string
    ctaUrl?: string
    qr?: boolean | string
  }
  if (!p.streamer && !p.handle && !p.frame && !p.goal && !p.cta && !p.style) return
  const patch: Partial<StreamerConfig> = {}
  if (p.streamer !== undefined) patch.enabled = p.streamer === true || p.streamer === '1'
  if (typeof p.style === 'string' && STYLE_IDS.has(p.style)) patch.style = p.style as BroadcastStyle
  if (typeof p.scale === 'string' && SCALE_IDS.has(p.scale)) patch.scale = p.scale as StreamerScale
  if (typeof p.backdrop === 'string' && BACKDROP_IDS.has(p.backdrop)) patch.backdrop = p.backdrop as StudioBackdrop
  if (typeof p.handle === 'string') patch.handle = p.handle.slice(0, 40)
  if (typeof p.platform === 'string' && PLATFORM_IDS.has(p.platform)) patch.platform = p.platform as StreamerPlatform
  if (typeof p.tagline === 'string') patch.tagline = p.tagline.slice(0, 64)
  if (typeof p.frame === 'string' && FRAME_IDS.has(p.frame)) patch.frame = p.frame as RecordingFrame
  if (p.live !== undefined) patch.liveBadge = p.live === true || p.live === '1'
  if (p.spotlight !== undefined) patch.spotlightPane = p.spotlight === true || p.spotlight === '1'
  if (typeof p.goal === 'string') patch.goal = p.goal.slice(0, 80)
  if (typeof p.cta === 'string') patch.ctaLabel = p.cta.slice(0, 48)
  if (typeof p.ctaUrl === 'string' && /^https?:\/\//i.test(p.ctaUrl)) patch.ctaUrl = p.ctaUrl.slice(0, 160)
  if (p.qr !== undefined) patch.ctaQr = p.qr === true || p.qr === '1'
  patchStreamerConfig(patch)
}
