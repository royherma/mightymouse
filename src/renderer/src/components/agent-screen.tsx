import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { ArrowDown, EyeOff, FolderOpen, X } from 'lucide-react'
import { CONFIG } from '../../../shared/config'
import {
  isSecretRedactionOn,
  maskScreenSecrets,
  redactForStream,
  screenSecretRanges,
  subscribeStreamer
} from '../streamer-mode'
import { Button } from './Button'
import { CopyButton } from './CopyButton'
import { findPaths, isFilePath, isMediaPath } from './local-path'
import { linkMenu, openFileInRail, openWeb } from '../hooks/useRailMode'
import { useTabActive } from '../hooks/useInterval'
import { PLACEHOLDER, pictureSpans, type Picture } from './agent-screen-pictures'
import {
  classifyScreenLines,
  findInlineHighlights,
  type InlineHighlight
} from './agent-screen-highlights'
import {
  findScreenLinks,
  lightWholeLink,
  type Link,
  type TerminalMediaAnchor
} from './agent-screen-links'
import { MediaPlayer } from './MediaPlayer'
import { TerminalDockedMedia, TerminalInlineMedia } from './agent-screen-media'
import { useMediaViewer } from './media-viewer'
import { HoverOpenPill, isHoverOpenPath, useHoverOpen, useHoverOpenLinks } from './hover-open-link'
import { ThreadFindBar } from './ThreadFindBar'
import { THREAD_FIND_EVENT } from '../hooks/useThreadFind'
import { TERM_ZOOM_EVENT } from '../mighty/pane-zoom'
import {
  useCopyOnSelect,
  useTerminalMediaMode,
  useTerminalMediaSize,
  type TerminalMediaSize
} from '../mighty/chat-view-flags'
import { clearTactileDraft, extractTerminalDraft, setTactileDraft } from '../tactile-draft'
import { dismissTactileOptions } from '../tactile-mode'
import type { ZoomKey } from '../../../shared/types'
import './AgentScreen.css'

interface Pen {
  fg?: string
  fgId?: number
  bg?: string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
  inverse?: boolean
}

interface Run {
  text: string
  pen: Pen
}

const BASE16 = [
  'rgb(30,30,30)',
  'rgb(205,49,49)',
  'rgb(13,188,121)',
  'rgb(229,229,16)',
  'rgb(36,114,200)',
  'rgb(188,63,188)',
  'rgb(17,168,205)',
  'rgb(229,229,229)',
  'rgb(102,102,102)',
  'rgb(241,76,76)',
  'rgb(35,209,139)',
  'rgb(245,245,67)',
  'rgb(59,142,234)',
  'rgb(214,112,214)',
  'rgb(41,184,219)',
  'rgb(255,255,255)'
]

function color256(n: number): string {
  if (n < 16) return BASE16[n]
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return `rgb(${v},${v},${v})`
  }
  const i = n - 16
  const step = (c: number): number => (c === 0 ? 0 : 55 + c * 40)
  return `rgb(${step(Math.floor(i / 36))},${step(Math.floor(i / 6) % 6)},${step(i % 6)})`
}

function applySgr(pen: Pen, params: number[]): Pen {
  const next = { ...pen }
  for (let i = 0; i < params.length; i++) {
    const p = params[i]
    if (p === 0) Object.keys(next).forEach((k) => delete next[k as keyof Pen])
    else if (p === 1) next.bold = true
    else if (p === 2) next.dim = true
    else if (p === 3) next.italic = true
    else if (p === 4) next.underline = true
    else if (p === 7) next.inverse = true
    else if (p === 22) next.bold = next.dim = false
    else if (p === 23) next.italic = false
    else if (p === 24) next.underline = false
    else if (p === 27) next.inverse = false
    else if ((p >= 30 && p <= 37) || (p >= 90 && p <= 97)) {
      next.fg = BASE16[p >= 90 ? p - 82 : p - 30]
      delete next.fgId
    } else if (p >= 40 && p <= 47) next.bg = BASE16[p - 40]
    else if (p >= 100 && p <= 107) next.bg = BASE16[p - 92]
    else if (p === 39) {
      delete next.fg
      delete next.fgId
    } else if (p === 49) delete next.bg
    else if (p === 38 || p === 48) {
      const key = p === 38 ? 'fg' : 'bg'
      if (params[i + 1] === 5) {
        next[key] = color256(params[i + 2] ?? 0)
        if (key === 'fg') next.fgId = params[i + 2] ?? 0
        i += 2
      } else if (params[i + 1] === 2) {
        next[key] = `rgb(${params[i + 2] ?? 0},${params[i + 3] ?? 0},${params[i + 4] ?? 0})`
        if (key === 'fg')
          next.fgId =
            ((params[i + 2] ?? 0) << 16) | ((params[i + 3] ?? 0) << 8) | (params[i + 4] ?? 0)
        i += 4
      }
    }
  }
  return next
}

// eslint-disable-next-line no-control-regex
const ESCAPE = /\x1b\[([\d;:]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]/g

export function parseAnsi(line: string, start: Pen): { runs: Run[]; pen: Pen } {
  const runs: Run[] = []
  let pen = start
  let last = 0
  for (const match of line.matchAll(ESCAPE)) {
    if (match.index > last) runs.push({ text: line.slice(last, match.index), pen })
    if (match[2] === 'm') {
      const params = match[1] === '' ? [0] : match[1].split(/[;:]/).map((n) => Number(n) || 0)
      pen = applySgr(pen, params)
    }
    last = match.index + match[0].length
  }
  if (last < line.length) runs.push({ text: line.slice(last), pen })
  return { runs, pen }
}

function runStyle(pen: Pen): React.CSSProperties | undefined {
  const fg = pen.inverse ? (pen.bg ?? 'var(--agent-screen-bg)') : pen.fg
  const bg = pen.inverse ? (pen.fg ?? 'var(--agent-screen-fg)') : pen.bg
  if (!fg && !bg && !pen.bold && !pen.dim && !pen.italic && !pen.underline) return undefined
  return {
    color: fg,
    backgroundColor: bg,
    fontWeight: pen.bold ? 700 : undefined,
    opacity: pen.dim ? 0.6 : undefined,
    fontStyle: pen.italic ? 'italic' : undefined,
    textDecoration: pen.underline ? 'underline' : undefined
  }
}

type Screen = {
  images?: Record<number, number>
  text: string
  cols: number
  rows: number
  cursor?: { x: number; y: number }
  history?: number
  alt?: boolean
}
type PaneKey = { text: string } | { key: string } | { paste: string }

const LAST_SCREENS = new Map<string, Screen>()
const LAST_SCREENS_MAX = 60
const LAST_FITTED = new Map<string, boolean>()

function rememberScreen(ref: string, screen: Screen): void {
  LAST_SCREENS.delete(ref)
  LAST_SCREENS.set(ref, screen)
  if (LAST_SCREENS.size > LAST_SCREENS_MAX) LAST_SCREENS.delete(LAST_SCREENS.keys().next().value!)
}

function rememberFitted(ref: string, ok: boolean): void {
  LAST_FITTED.delete(ref)
  LAST_FITTED.set(ref, ok)
  if (LAST_FITTED.size > LAST_SCREENS_MAX) LAST_FITTED.delete(LAST_FITTED.keys().next().value!)
}
type CachedLine = { pen: Pen; spans: React.ReactNode[] }
type LineCache = {
  cwd?: string
  pictures: ReadonlyMap<number, Picture>
  byKey: Map<string, CachedLine>
}
const LINE_CACHES = new Map<string, LineCache>()

function rememberLines(ref: string, cache: LineCache): void {
  LINE_CACHES.delete(ref)
  LINE_CACHES.set(ref, cache)
  if (LINE_CACHES.size > LAST_SCREENS_MAX) LINE_CACHES.delete(LINE_CACHES.keys().next().value!)
}

const MAX_MEDIA_PER_LINE = 6
const MEDIA_EXT_HINT = /\.(?:png|jpe?g|gif|webp|svg|mp4|mov|webm|m4v)\b/i
const MEDIA_END = /\.(?:png|jpe?g|gif|webp|svg|mp4|mov|webm|m4v)$/i
const MEDIA_STRIP_PX: Record<TerminalMediaSize, { inline: number; docked: number }> = {
  compact: { inline: 112, docked: 92 },
  medium: { inline: 164, docked: 132 },
  large: { inline: 212, docked: 168 }
}

function mediaStripHeight(size: TerminalMediaSize): number {
  return MEDIA_STRIP_PX[size].inline
}

function wrapsPath(joined: string, line: string, next: string, cols: number): boolean {
  const head = joined.trimEnd().split(/\s/).pop() ?? ''
  const rest = /^\s*([\w.@%+~/-]+)/.exec(next)?.[1]
  if (!rest || !head.includes('/') || !/[\w./@%+~-]$/.test(head) || MEDIA_END.test(head))
    return false
  return line.trimEnd().length + rest.length >= cols - 4
}

const ANCHOR_PREFIX = /^[•·▪▸►│|]\s*/

function normalizeAnchorLine(line: string): string {
  return line.trim().replace(ANCHOR_PREFIX, '')
}

function extractScreenMedia(
  plain: readonly string[],
  cols: number,
  cwd: string | undefined,
  failed: ReadonlySet<string>,
  anchors?: readonly TerminalMediaAnchor[]
): { byLine: ReadonlyMap<number, readonly string[]>; all: string[] } {
  const byLine = new Map<number, string[]>()
  const seen = new Set<string>()
  const all: string[] = []
  const wrapThreshold = Math.max(20, cols - 2)
  const blocks: { start: number; end: number; paths: string[] }[] = []

  const anchorsByLabel = new Map<string, string[]>()
  for (const a of anchors ?? []) {
    if (!a.label || failed.has(a.path)) continue
    const list = anchorsByLabel.get(a.label) ?? []
    list.push(a.path)
    anchorsByLabel.set(a.label, list)
  }
  const anchorQueues = new Map<string, string[]>()
  if (anchorsByLabel.size > 0) {
    const labelCounts = new Map<string, number>()
    for (const line of plain) {
      const norm = normalizeAnchorLine(line)
      if (anchorsByLabel.has(norm)) labelCounts.set(norm, (labelCounts.get(norm) ?? 0) + 1)
    }
    for (const [label, paths] of anchorsByLabel) {
      const count = labelCounts.get(label) ?? 0
      if (count > 0) anchorQueues.set(label, paths.slice(Math.max(0, paths.length - count)))
    }
  }

  let i = 0
  while (i < plain.length) {
    let end = i
    let joined = plain[i]
    while (
      end + 1 < plain.length &&
      ((plain[end].trimEnd().length >= wrapThreshold &&
        /^[^\s]/.test(plain[end + 1]) &&
        !MEDIA_END.test(joined.trimEnd())) ||
        wrapsPath(joined, plain[end], plain[end + 1], cols))
    ) {
      end++
      joined = joined.trimEnd() + plain[end].trimStart()
    }
    const paths: string[] = []
    if (MEDIA_EXT_HINT.test(joined)) {
      for (const found of findPaths(joined, cwd)) {
        if (!isMediaPath(found.path) || failed.has(found.path) || seen.has(found.path)) continue
        seen.add(found.path)
        all.push(found.path)
        paths.push(found.path)
      }
    }
    if (paths.length === 0 && anchorQueues.size > 0) {
      const queue =
        anchorQueues.get(normalizeAnchorLine(plain[i])) ??
        (end > i ? anchorQueues.get(normalizeAnchorLine(joined)) : undefined)
      const path = queue?.shift()
      if (path && !failed.has(path) && !seen.has(path)) {
        seen.add(path)
        all.push(path)
        paths.push(path)
      }
    }
    if (paths.length > 0) blocks.push({ start: i, end, paths })
    i = end + 1
  }

  let cluster: { end: number; paths: string[] } | null = null
  const flush = (): void => {
    if (cluster && cluster.paths.length > 0)
      byLine.set(cluster.end, cluster.paths.slice(0, MAX_MEDIA_PER_LINE))
    cluster = null
  }
  for (const b of blocks) {
    if (cluster) {
      const gapLines = plain.slice(cluster.end + 1, b.start)
      const canMerge = gapLines.length <= 1 && gapLines.every((l) => l.trim() === '')
      if (canMerge) {
        cluster.end = b.end
        cluster.paths.push(...b.paths)
        continue
      }
      flush()
    }
    cluster = { end: b.end, paths: [...b.paths] }
  }
  flush()
  return { byLine, all }
}

type FindMatch = { start: number; end: number; active: boolean }
type PaneFindState = {
  matches: { line: number; col: number; len: number }[]
  history: number
  rows: number
}

function findLineMatches(text: string, needle: string, activeCol: number | undefined): FindMatch[] {
  if (!needle) return []
  const lower = text.toLowerCase()
  const out: FindMatch[] = []
  let from = 0
  while (from < lower.length) {
    const idx = lower.indexOf(needle, from)
    if (idx === -1) break
    out.push({ start: idx, end: idx + needle.length, active: activeCol === idx })
    from = idx + needle.length
  }
  return out
}

function lineSpans(
  runs: Run[],
  links: Link[],
  pictures: ReadonlyMap<number, Picture>,
  highlights: readonly InlineHighlight[],
  blurRanges: readonly [number, number][],
  findMatches: readonly FindMatch[]
): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let at = 0
  runs.forEach((run, j) => {
    if (run.text.includes(PLACEHOLDER)) {
      out.push(...pictureSpans(run.text, run.pen.fgId, pictures, String(j), runStyle(run.pen)))
      at += run.text.length
      return
    }
    let from = 0
    while (from < run.text.length) {
      const pos = at + from
      const link = links.find((l) => pos >= l.start && pos < l.end)
      const hl = link ? undefined : highlights.find((h) => pos >= h.start && pos < h.end)
      const blur = blurRanges.find(([s, e]) => pos >= s && pos < e)
      const hit = findMatches.find((m) => pos >= m.start && pos < m.end)
      const nextStop = Math.min(
        Infinity,
        ...(link ? [link.end] : links.filter((l) => l.start > pos).map((l) => l.start)),
        ...(hl ? [hl.end] : highlights.filter((h) => h.start > pos).map((h) => h.start)),
        ...(blur ? [blur[1]] : blurRanges.filter(([s]) => s > pos).map(([s]) => s)),
        ...(hit ? [hit.end] : findMatches.filter((m) => m.start > pos).map((m) => m.start))
      )
      const to = Math.min(run.text.length, nextStop - at)
      out.push(
        <span
          key={`${j}.${from}`}
          style={runStyle(run.pen)}
          data-link={link?.kind}
          data-opens-on-hover={
            (link && (link.kind === 'url' || isHoverOpenPath(link.href))) || undefined
          }
          data-href={link?.href}
          data-hl-inline={hl?.kind}
          data-hl-tone={hl?.tone}
          data-secret-blur={blur ? '' : undefined}
          data-find-match={hit ? (hit.active ? 'active' : 'hit') : undefined}
        >
          {run.text.slice(from, to)}
        </span>
      )
      from = to
    }
    at += run.text.length
  })
  return out
}

const VIDEO_FILE = /\.(mp4|mov|webm|m4v)$/i
const AUDIO_FILE = /\.(wav|mp3|m4a|aac|ogg|flac)$/i

function mediaKind(kind: string | undefined, href: string): 'audio' | 'video' | null {
  if (kind !== 'path') return null
  return VIDEO_FILE.test(href) ? 'video' : AUDIO_FILE.test(href) ? 'audio' : null
}

function openLink(kind: string | undefined, href: string, external: boolean): void {
  if (kind === 'url') void openWeb(href, external)
  else if (external || !isFilePath(href) || !openFileInRail(href)) void window.api.openPath(href)
}

function shellEscape(path: string): string {
  return path.replace(/[^\w\-./@%+=:,~]/g, '\\$&')
}

export function droppedText(data: DataTransfer): string {
  const paths = Array.from(data.files, (f) => window.api.pathForFile(f)).filter(Boolean)
  return paths.length ? `${paths.map(shellEscape).join(' ')} ` : data.getData('text/plain')
}

const NAMED_KEYS: Record<string, string> = {
  Enter: 'Enter',
  Backspace: 'BSpace',
  Delete: 'DC',
  Tab: 'Tab',
  Escape: 'Escape',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PPage',
  PageDown: 'NPage'
}

function paneKey(e: React.KeyboardEvent): PaneKey | 'paste' | null {
  if (e.nativeEvent.isComposing) return null
  if (e.metaKey) {
    if (e.key === 'v' && !e.shiftKey) return 'paste'
    if (e.key === 'Backspace') return { key: 'C-u' }
    if (e.key === 'Delete') return { key: 'C-k' }
    if (e.key === 'ArrowLeft') return { key: 'C-a' }
    if (e.key === 'ArrowRight') return { key: 'C-e' }
    return null
  }
  if (e.key === 'Enter' && (e.shiftKey || e.altKey)) return { key: 'M-Enter' }
  if (e.key === 'Tab' && e.shiftKey) return { key: 'BTab' }
  if (e.key === 'Backspace' && e.altKey) return { key: 'C-w' }
  if (e.key === 'Delete' && e.altKey) return { key: 'M-d' }
  if ((e.altKey || e.ctrlKey) && e.key === 'ArrowLeft') return { key: 'M-b' }
  if ((e.altKey || e.ctrlKey) && e.key === 'ArrowRight') return { key: 'M-f' }
  if (e.ctrlKey && /^[a-z]$/i.test(e.key)) return { key: `C-${e.key.toLowerCase()}` }
  if (NAMED_KEYS[e.key]) return { key: NAMED_KEYS[e.key] }
  if (e.key.length === 1 && !e.ctrlKey) return { text: e.key }
  return null
}

function coalesce(keys: PaneKey[]): PaneKey[] {
  const out: PaneKey[] = []
  for (const k of keys) {
    const prev = out[out.length - 1]
    if ('text' in k && prev && 'text' in prev) out[out.length - 1] = { text: prev.text + k.text }
    else out.push(k)
  }
  return out
}

const MAX_ZOOM = 6

type View = { scale: number; x: number; y: number }

function clampView(v: View, w: number, h: number): View {
  const scale = Math.min(MAX_ZOOM, Math.max(1, v.scale))
  return {
    scale,
    x: Math.min(0, Math.max(w - w * scale, v.x)),
    y: Math.min(0, Math.max(h - h * scale, v.y))
  }
}

const FILL_FONT_PX = 13
const MIN_FONT_PX = 10
const MAX_FONT_PX = 26
const FONT_KEY = 'mm.termFont.'

function savedFont(ref: string): number {
  try {
    const px = Number(localStorage.getItem(FONT_KEY + ref))
    return px >= MIN_FONT_PX && px <= MAX_FONT_PX ? px : FILL_FONT_PX
  } catch {
    return FILL_FONT_PX
  }
}

const PICTURES = new Map<string, Picture | null>()
const PICTURES_MAX = 64

function usePictures(
  ref: string,
  versions: Record<number, number> | undefined
): ReadonlyMap<number, Picture> {
  const [rev, redraw] = useState(0)
  const versionsKey = JSON.stringify(versions)
  useEffect(() => {
    const wanted = Object.entries(versions ?? {})
    let alive = true
    for (const [id, version] of wanted) {
      const key = `${ref}|${id}|${version}`
      if (PICTURES.has(key)) continue
      PICTURES.set(key, null)
      void window.api
        .agentRelaySessionImage(ref, Number(id))
        .catch(() => null)
        .then((picture) => {
          PICTURES.set(key, picture)
          while (PICTURES.size > PICTURES_MAX) PICTURES.delete(PICTURES.keys().next().value!)
          if (alive) redraw((n) => n + 1)
        })
    }
    return () => {
      alive = false
    }
  }, [ref, versionsKey])
  return useMemo(() => {
    const shown = new Map<number, Picture>()
    for (const [id, version] of Object.entries(versions ?? {})) {
      const picture = PICTURES.get(`${ref}|${id}|${version}`)
      if (picture) shown.set(Number(id), picture)
    }
    return shown
  }, [ref, versionsKey, rev])
}

export const AgentScreen = memo(function AgentScreen(props: {
  sessionRef: string
  fill?: boolean
  cwd?: string
  active?: boolean
  autoFocus?: boolean
  focusSignal?: number
  mediaAnchors?: readonly TerminalMediaAnchor[]
  onHide?: () => void
}): React.JSX.Element | null {
  const [screen, setScreen] = useState<Screen | null>(
    () => LAST_SCREENS.get(props.sessionRef) ?? null
  )
  const pictures = usePictures(props.sessionRef, screen?.images)
  const [player, setPlayer] = useState<{ path: string; kind: 'audio' | 'video' } | null>(null)
  const [back, setBack] = useState(0)
  const [prefixLines, setPrefixLines] = useState<string[]>([])
  const [scrolledUp, setScrolledUp] = useState(false)
  const [cmdHeld, setCmdHeld] = useState(false)
  const [hoverOpenLinks] = useHoverOpenLinks()
  const [copyOnSelect] = useCopyOnSelect()
  const [mediaMode] = useTerminalMediaMode()
  const [mediaSize] = useTerminalMediaSize()
  const [failedState, setFailedState] = useState<{ ref: string; set: ReadonlySet<string> }>(() => ({
    ref: props.sessionRef,
    set: new Set()
  }))
  const failedMedia = useMemo(
    () => (failedState.ref === props.sessionRef ? failedState.set : new Set<string>()),
    [failedState, props.sessionRef]
  )
  const [dockedCollapsed, setDockedCollapsed] = useState(false)
  const [dockedDismissed, setDockedDismissed] = useState<{ ref: string; key: string | null }>({
    ref: props.sessionRef,
    key: null
  })
  const dockedDismissedKey = dockedDismissed.ref === props.sessionRef ? dockedDismissed.key : null
  const hoverOpen = useHoverOpen(Boolean(props.fill && hoverOpenLinks))
  const [dropping, setDropping] = useState(false)
  const [fitted, setFitted] = useState<boolean | null>(
    () => LAST_FITTED.get(props.sessionRef) ?? null
  )
  const backRef = useRef(0)
  const wheelRest = useRef(0)
  const scrolledUpRef = useRef(false)
  const loadingPageRef = useRef(false)
  const prefixCountRef = useRef(0)
  const baseHistoryRef = useRef(0)
  const prependAnchorRef = useRef<number | null>(null)
  const screenRef = useRef<Screen | null>(null)
  screenRef.current = screen
  const [controlling, setControlling] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 })
  const [zoomShown, setZoomShown] = useState(false)
  const [badge, setBadge] = useState<string | null>(null)
  const [fontPx, setFontPx] = useState(() => savedFont(props.sessionRef))
  const queue = useRef<PaneKey[]>([])
  const sending = useRef(false)
  const controllingRef = useRef(false)
  const refresh = useRef<() => void>(() => {})
  const wrapRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findFocusSignal, setFindFocusSignal] = useState(0)
  const [findResult, setFindResult] = useState<PaneFindState | null>(null)
  const [findIndex, setFindIndex] = useState(0)
  const asked = useRef<{ cols: number; rows: number; tries: number } | null>(null)
  const refit = useRef<(force?: boolean) => void>(() => {})
  const glassRef = useRef<HTMLDivElement>(null)
  const zoomTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const drag = useRef<{ x: number; y: number; view: View } | null>(null)
  const selectingRef = useRef(false)
  const hasScreen = screen !== null
  const viewRef = useRef(view)
  viewRef.current = view

  const tabActive = useTabActive()
  const active = props.active !== false && tabActive

  useEffect(() => {
    if (!props.autoFocus || !active || !hasScreen) return
    const box = boxRef.current
    if (!box || box.contains(document.activeElement)) return
    const current = document.activeElement
    if (
      current instanceof HTMLElement &&
      current.closest('input, textarea, [contenteditable="true"], [role="dialog"]')
    )
      return
    box.focus({ preventScroll: true })
  }, [props.autoFocus, props.focusSignal, active, hasScreen, props.sessionRef])

  useEffect(() => {
    if (!active) {
      controllingRef.current = false
      setControlling(false)
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    setScreen(LAST_SCREENS.get(props.sessionRef) ?? null)
    setFitted(LAST_FITTED.get(props.sessionRef) ?? null)
    setFontPx(savedFont(props.sessionRef))
    setView({ scale: 1, x: 0, y: 0 })
    backRef.current = 0
    setBack(0)
    scrolledUpRef.current = false
    setScrolledUp(false)
    prefixCountRef.current = 0
    setPrefixLines([])
    loadingPageRef.current = false
    const selecting = (): boolean => {
      const sel = window.getSelection()
      return !!sel && !sel.isCollapsed && !!boxRef.current?.contains(sel.anchorNode)
    }
    let busy = false
    let again = false
    let streamed = false
    let lastTick = 0
    let paced: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      clearTimeout(timer)
      lastTick = Date.now()
      if (busy) {
        again = true
        return
      }
      busy = true
      do {
        again = false
        if (document.visibilityState === 'visible' && !selecting() && !scrolledUpRef.current) {
          const next = await window.api
            .agentRelaySessionScreen(props.sessionRef, backRef.current)
            .catch(() => null)
          if (!alive) return
          if (next && backRef.current === 0) {
            rememberScreen(props.sessionRef, next)
            baseHistoryRef.current = next.history ?? 0
          }
          streamed = next?.streamed ?? false
          setScreen((prev) =>
            prev?.text === next?.text &&
            prev?.cols === next?.cols &&
            prev?.rows === next?.rows &&
            JSON.stringify(prev?.images) === JSON.stringify(next?.images) &&
            prev?.cursor?.x === next?.cursor?.x &&
            prev?.cursor?.y === next?.cursor?.y
              ? prev
              : next
          )
        }
      } while (again && alive)
      busy = false
      if (!alive) return
      timer = setTimeout(
        () => void tick(),
        streamed
          ? CONFIG.AGENT_RELAY.PANE_SCREEN_STREAM_FALLBACK_MS
          : controllingRef.current
            ? CONFIG.AGENT_RELAY.PANE_SCREEN_CONTROL_POLL_MS
            : CONFIG.AGENT_RELAY.PANE_SCREEN_POLL_MS
      )
    }
    refresh.current = () => void tick()
    let watching = false
    // The stream's tmux client marks the pane focused, so it only stays connected while this is on screen.
    const syncWatch = (): void => {
      const want = alive && document.visibilityState === 'visible'
      if (want === watching) return
      watching = want
      void (want
        ? window.api.agentRelaySessionWatch(props.sessionRef)
        : window.api.agentRelaySessionUnwatch(props.sessionRef))
      if (want) void tick()
    }
    const offChanged = window.api.onAgentRelaySessionScreenChanged((ref) => {
      if (ref !== props.sessionRef || paced) return
      const frameMs = controllingRef.current ? 33 : CONFIG.AGENT_RELAY.PANE_SCREEN_WATCH_FRAME_MS
      const wait = lastTick + frameMs - Date.now()
      if (wait <= 0) void tick()
      else
        paced = setTimeout(() => {
          paced = undefined
          void tick()
        }, wait)
    })
    document.addEventListener('visibilitychange', syncWatch)
    syncWatch()
    void tick()
    return () => {
      alive = false
      clearTimeout(timer)
      clearTimeout(paced)
      offChanged()
      document.removeEventListener('visibilitychange', syncWatch)
      syncWatch()
    }
  }, [props.sessionRef, active])

  const showZoom = (text: string | null = null): void => {
    setBadge(text)
    setZoomShown(true)
    clearTimeout(zoomTimer.current)
    zoomTimer.current = setTimeout(
      () => setZoomShown(false),
      CONFIG.AGENT_RELAY.PANE_SCREEN_ZOOM_BADGE_MS
    )
  }

  const scrollTo = (lines: number): void => {
    const next = Math.max(0, Math.min(screenRef.current?.history ?? 0, Math.round(lines)))
    if (next === 0) {
      scrolledUpRef.current = false
      setScrolledUp(false)
      prefixCountRef.current = 0
      setPrefixLines([])
      const box = boxRef.current
      if (box) box.scrollTop = box.scrollHeight
    }
    if (next === backRef.current) {
      if (next === 0) refresh.current()
      return
    }
    backRef.current = next
    setBack(next)
    refresh.current()
  }

  const loadOlderPage = useCallback(async (): Promise<void> => {
    if (loadingPageRef.current) return
    const s = screenRef.current
    if (!s || s.alt || !props.fill) return
    const history = baseHistoryRef.current || s.history || 0
    const loaded = prefixCountRef.current
    if (loaded >= history) return
    const want = Math.min(Math.max(20, s.rows), history - loaded)
    if (want <= 0) return
    loadingPageRef.current = true
    try {
      const page = await window.api
        .agentRelaySessionScreen(props.sessionRef, loaded + want)
        .catch(() => null)
      if (!page?.text) return
      const chunk = page.text.split('\n').slice(0, want)
      if (chunk.length === 0) return
      const box = boxRef.current
      if (box) prependAnchorRef.current = box.scrollHeight
      prefixCountRef.current = loaded + chunk.length
      setPrefixLines((prev) => [...chunk, ...prev])
    } finally {
      loadingPageRef.current = false
    }
  }, [props.fill, props.sessionRef])

  const jumpToMatch = useCallback((res: PaneFindState, idx: number): void => {
    const match = res.matches[idx]
    if (!match || res.history <= 0) return
    const viewStart = res.history - backRef.current
    const viewEnd = viewStart + res.rows - 1
    if (match.line >= viewStart && match.line <= viewEnd) return
    const targetBack = Math.max(
      0,
      Math.min(res.history, res.history + Math.floor(res.rows / 2) - match.line)
    )
    backRef.current = targetBack
    setBack(targetBack)
    refresh.current()
  }, [])

  useEffect(() => {
    setFindOpen(false)
    setFindQuery('')
    setFindResult(null)
    setFindIndex(0)
  }, [props.sessionRef])

  useEffect(() => {
    const wrap = wrapRef.current
    if (!props.fill || !wrap) return
    const onFind = (): void => {
      setFindOpen(true)
      setFindFocusSignal((n) => n + 1)
    }
    wrap.addEventListener(THREAD_FIND_EVENT, onFind)
    return () => wrap.removeEventListener(THREAD_FIND_EVENT, onFind)
  }, [props.fill, hasScreen])

  useEffect(() => {
    if (!findOpen) return
    const needle = findQuery.trim().toLowerCase()
    if (!needle) {
      setFindResult(null)
      setFindIndex(0)
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      const searchVisible = (): PaneFindState | null => {
        const s = screenRef.current
        if (!s) return null
        const plainLines = s.text.split('\n').map((l) => l.replace(ESCAPE, ''))
        const matches: { line: number; col: number; len: number }[] = []
        const base = (s.history ?? 0) - backRef.current
        plainLines.forEach((line, i) => {
          const lower = line.toLowerCase()
          let from = 0
          while (from < lower.length) {
            const idx = lower.indexOf(needle, from)
            if (idx === -1) break
            matches.push({ line: base + i, col: idx, len: needle.length })
            from = idx + needle.length
          }
        })
        return { matches, history: s.history ?? 0, rows: s.rows }
      }
      const req =
        typeof window.api.agentRelaySessionFind === 'function'
          ? window.api.agentRelaySessionFind(props.sessionRef, findQuery).catch(() => null)
          : Promise.resolve(null)
      void req.then((remote) => {
        if (!alive) return
        const res = remote ?? searchVisible()
        if (!res) return
        setFindResult(res)
        if (res.matches.length === 0) {
          setFindIndex(0)
          return
        }
        const viewStart = res.history - backRef.current
        const viewEnd = viewStart + res.rows - 1
        const inView = res.matches.findIndex((m) => m.line >= viewStart && m.line <= viewEnd)
        const startIdx = inView >= 0 ? inView : res.matches.length - 1
        setFindIndex(startIdx)
        jumpToMatch(res, startIdx)
      })
    }, 80)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [findOpen, findQuery, props.sessionRef, jumpToMatch])

  const stepFind = (delta: number): void => {
    if (!findResult || findResult.matches.length === 0) return
    const next = (findIndex + delta + findResult.matches.length) % findResult.matches.length
    setFindIndex(next)
    jumpToMatch(findResult, next)
  }

  const closeFind = (): void => {
    setFindOpen(false)
    setFindResult(null)
    setFindIndex(0)
    boxRef.current?.focus()
  }

  useEffect(() => {
    const box = boxRef.current
    const glass = glassRef.current
    if (!box || !glass) return
    // React's onWheel is passive, and a pinch must not also zoom the whole window.
    const onWheel = (e: WheelEvent): void => {
      if (!props.fill) return
      const w = glass.offsetWidth
      const h = glass.offsetHeight
      const v = viewRef.current
      if (e.ctrlKey) {
        e.preventDefault()
        const rect = box.getBoundingClientRect()
        const px = e.clientX - rect.left - glass.offsetLeft
        const py = e.clientY - rect.top - glass.offsetTop
        const scale = Math.min(MAX_ZOOM, Math.max(1, v.scale * Math.exp(-e.deltaY * 0.01)))
        const k = scale / v.scale
        const next = clampView({ scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, w, h)
        viewRef.current = next
        setView(next)
        showZoom()
        return
      }
      if (v.scale === 1) {
        const s = screenRef.current
        if (!s?.alt) {
          if (e.deltaY < 0 && box.scrollTop < 320) {
            if (!scrolledUpRef.current) {
              scrolledUpRef.current = true
              setScrolledUp(true)
            }
            void loadOlderPage()
          }
          return
        }
        e.preventDefault()
        const fontPx = parseFloat(getComputedStyle(glass).fontSize) || 13
        const linePx = parseFloat(getComputedStyle(glass).lineHeight) || fontPx * 1.2
        wheelRest.current += -e.deltaY / linePx
        const whole = Math.trunc(wheelRest.current)
        if (whole === 0) return
        wheelRest.current -= whole
        const rect = glass.getBoundingClientRect()
        const col = Math.max(
          0,
          Math.min(s.cols - 1, Math.floor((e.clientX - rect.left) / (fontPx * 0.602)))
        )
        const row = Math.max(0, Math.min(s.rows - 1, Math.floor((e.clientY - rect.top) / linePx)))
        const wheel = whole > 0 ? 'up' : 'down'
        const steps = Array.from(
          { length: Math.min(10, Math.abs(whole)) },
          () => ({ wheel, col, row }) as const
        )
        void window.api
          .agentRelaySessionKeys(props.sessionRef, steps)
          .then((ok) => ok && refresh.current())
        return
      }
      e.preventDefault()
      const next = clampView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }, w, h)
      viewRef.current = next
      setView(next)
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => box.removeEventListener('wheel', onWheel)
  }, [hasScreen, props.sessionRef, loadOlderPage])

  useEffect(() => () => clearTimeout(zoomTimer.current), [])

  useEffect(() => {
    const box = boxRef.current
    if (!props.fill || !box) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const fit = (force = false): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (box.clientWidth === 0 || !box.checkVisibility()) return
        const pad = getComputedStyle(box)
        const cols = Math.floor(
          (box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight)) /
            (fontPx * 0.602)
        )
        const rows = Math.floor(
          (box.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom)) /
            (fontPx * 1.2)
        )
        const want = {
          cols: Math.max(40, Math.min(400, cols)),
          rows: Math.max(10, Math.min(200, rows))
        }
        const prev = asked.current
        if (!force && prev && prev.cols === want.cols && prev.rows === want.rows) return
        asked.current =
          prev?.cols === want.cols && prev.rows === want.rows ? prev : { ...want, tries: 0 }
        void window.api.agentRelaySessionFit(props.sessionRef, cols, rows, true).then((ok) => {
          rememberFitted(props.sessionRef, ok)
          setFitted(ok)
          refresh.current()
        })
      }, 150)
    }
    refit.current = fit
    const observer = new ResizeObserver(() => fit(false))
    observer.observe(box)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      asked.current = null
      refit.current = () => {}
    }
  }, [props.fill, hasScreen, props.sessionRef, fontPx])

  useEffect(() => {
    if (!props.fill) return
    const ref = props.sessionRef
    return () => {
      void window.api.agentRelaySessionReturn(ref)
    }
  }, [props.fill, props.sessionRef])

  useEffect(() => {
    const box = boxRef.current
    if (!props.fill || !box) return
    const ref = props.sessionRef
    const onZoom = (e: Event): void => {
      const key = (e as CustomEvent<ZoomKey>).detail
      setFontPx((px) => {
        const next =
          key === 'reset'
            ? FILL_FONT_PX
            : Math.min(MAX_FONT_PX, Math.max(MIN_FONT_PX, px + (key === 'in' ? 1 : -1)))
        try {
          if (next === FILL_FONT_PX) localStorage.removeItem(FONT_KEY + ref)
          else localStorage.setItem(FONT_KEY + ref, String(next))
        } catch {
          // zoom still applies until the view closes
        }
        showZoom(`${Math.round((next / FILL_FONT_PX) * 100)}%`)
        return next
      })
    }
    box.addEventListener(TERM_ZOOM_EVENT, onZoom)
    return () => box.removeEventListener(TERM_ZOOM_EVENT, onZoom)
  }, [props.fill, hasScreen, props.sessionRef])

  useEffect(() => {
    const want = asked.current
    if (!props.fill || fitted !== true || !screen || !want) return
    if (Math.abs(screen.cols - want.cols) <= 2 && Math.abs(screen.rows - want.rows) <= 2) {
      want.tries = 0
      return
    }
    // Something else resized the pane under us; take it back, but give up after 3 so two views never fight forever.
    if (want.tries >= 3) return
    want.tries++
    refit.current(true)
  }, [props.fill, fitted, screen?.cols, screen?.rows])

  useEffect(() => {
    if (!props.fill) return
    const onKey = (e: KeyboardEvent): void => setCmdHeld(e.metaKey)
    const off = (): void => setCmdHeld(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', off)
    }
  }, [props.fill])

  const flush = useCallback(async (): Promise<void> => {
    if (sending.current) return
    sending.current = true
    while (queue.current.length > 0) {
      const batch = coalesce(queue.current.splice(0))
      const ok = await window.api.agentRelaySessionKeys(props.sessionRef, batch).catch(() => false)
      setSendFailed(!ok)
    }
    sending.current = false
    refresh.current()
  }, [props.sessionRef])

  const send = (key: PaneKey): void => {
    scrollTo(0)
    queue.current.push(key)
    void flush()
  }

  const setMode = (on: boolean): void => {
    controllingRef.current = on
    setControlling(on)
    if (!on) setSendFailed(false)
    refresh.current()
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    hoverOpen.cancel()
    if (!controlling) {
      if (e.key === 'Enter') {
        e.preventDefault()
        setMode(true)
      }
      return
    }
    const key = paneKey(e)
    if (!key) return
    e.preventDefault()
    e.stopPropagation()
    if (key === 'paste') {
      void navigator.clipboard
        .readText()
        .catch(() => '')
        .then((text) => send(text ? { paste: text } : { key: 'C-v' }))
      return
    }
    if (typeof key === 'object' && 'key' in key && key.key === 'Enter') {
      clearTactileDraft(props.sessionRef)
      dismissTactileOptions(props.sessionRef)
    }
    send(key)
  }

  const linkAt = (target: EventTarget): HTMLElement | null =>
    target instanceof HTMLElement ? target.closest<HTMLElement>('[data-href]') : null

  const openTerminalLink = (
    linkKind: string | undefined,
    href: string,
    external: boolean
  ): void => {
    const kind = external ? null : mediaKind(linkKind, href)
    if (kind) setPlayer({ path: href, kind })
    else openLink(linkKind, href, external)
  }

  const onDrop = (e: React.DragEvent): void => {
    if (!props.fill) return
    e.preventDefault()
    e.stopPropagation()
    setDropping(false)
    const text = droppedText(e.dataTransfer)
    if (!text) return
    boxRef.current?.focus()
    send({ paste: text })
  }

  useEffect(() => {
    if (!copyOnSelect) return
    const onUp = (): void => {
      if (!selectingRef.current) return
      selectingRef.current = false
      requestAnimationFrame(() => {
        const sel = window.getSelection()
        if (!sel || sel.isCollapsed) return
        const box = boxRef.current
        if (!box || (!box.contains(sel.anchorNode) && !box.contains(sel.focusNode))) return
        const text = sel.toString()
        if (!text.trim()) return
        void navigator.clipboard.writeText(text).then(
          () => showZoom(CONFIG.UI_LABELS.COPY_ON_SELECT_BADGE),
          () => {}
        )
      })
    }
    window.addEventListener('pointerup', onUp)
    return () => window.removeEventListener('pointerup', onUp)
  }, [copyOnSelect])

  const onPointerDown = (e: React.PointerEvent): void => {
    hoverOpen.cancel()
    if (e.button === 0 && view.scale === 1) selectingRef.current = true
    if (view.scale === 1 || e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, view }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const start = drag.current
    const glass = glassRef.current
    if (start && glass) {
      setView(
        clampView(
          {
            ...start.view,
            x: start.view.x + e.clientX - start.x,
            y: start.view.y + e.clientY - start.y
          },
          glass.offsetWidth,
          glass.offsetHeight
        )
      )
      return
    }
    const link = props.fill && e.buttons === 0 ? linkAt(e.target) : null
    lightWholeLink(boxRef.current, link)
    if (!props.fill || !hoverOpenLinks) return
    if (e.buttons !== 0) {
      hoverOpen.cancel()
      return
    }
    if (link?.dataset.opensOnHover && link.dataset.href) {
      const href = link.dataset.href
      const kind = link.dataset.link
      hoverOpen.enter(
        href,
        link.getBoundingClientRect(),
        () => openTerminalLink(kind, href, false),
        {
          variant: 'terminal'
        }
      )
    } else {
      hoverOpen.leave()
    }
  }

  const onMediaFail = useCallback(
    (path: string) => {
      setFailedState((prev) => {
        const base = prev.ref === props.sessionRef ? prev.set : new Set<string>()
        if (base.has(path)) return prev
        const next = new Set(base)
        next.add(path)
        return { ref: props.sessionRef, set: next }
      })
    },
    [props.sessionRef]
  )

  const onOpenVideo = useCallback((path: string) => {
    setPlayer({ path, kind: 'video' })
  }, [])

  const redact = useSyncExternalStore(subscribeStreamer, isSecretRedactionOn, isSecretRedactionOn)
  const screenText = screen?.text
  useEffect(() => {
    if (back !== 0 || !screenText) {
      clearTactileDraft(props.sessionRef)
      return
    }
    const draft = extractTerminalDraft(screenText)
    setTactileDraft(props.sessionRef, draft ? { text: draft, source: 'terminal' } : null)
  }, [props.sessionRef, screenText, back])

  useEffect(() => () => clearTactileDraft(props.sessionRef), [props.sessionRef])
  const screenCols = screen?.cols ?? 0
  const findNeedle = findOpen ? findQuery.trim().toLowerCase() : ''
  const activeFindMatch = findOpen && findResult ? findResult.matches[findIndex] : undefined
  const findHistory = findResult?.history ?? screen?.history ?? 0

  const fullScreenText = useMemo(() => {
    if (screenText === undefined) return undefined
    if (prefixLines.length === 0) return screenText
    return `${prefixLines.join('\n')}\n${screenText}`
  }, [prefixLines, screenText])

  const plainLines = useMemo(
    () =>
      fullScreenText === undefined
        ? null
        : fullScreenText.split('\n').map((line) => line.replace(ESCAPE, '')),
    [fullScreenText]
  )

  const screenMedia = useMemo(() => {
    if (!props.fill || mediaMode === 'off' || !plainLines) {
      return { byLine: new Map<number, readonly string[]>(), all: [] as string[] }
    }
    return extractScreenMedia(plainLines, screenCols, props.cwd, failedMedia, props.mediaAnchors)
  }, [props.fill, mediaMode, plainLines, screenCols, props.cwd, failedMedia, props.mediaAnchors])

  const { open: openImage, viewer: mediaViewer } = useMediaViewer(screenMedia.all)
  const openImageRef = useRef(openImage)
  useEffect(() => {
    openImageRef.current = openImage
  }, [openImage])
  const onOpenImage = useCallback((path: string) => openImageRef.current(path), [])
  const stripHeightPx = mediaStripHeight(mediaSize)
  const dockedKey = screenMedia.all.join('|')
  const showDockedMedia =
    mediaMode === 'docked' && screenMedia.all.length > 0 && dockedDismissedKey !== dockedKey
  const hasInlineMedia = mediaMode === 'inline' && screenMedia.byLine.size > 0

  const cursorRow = screen?.cursor ? prefixLines.length + screen.cursor.y : -1
  const inlineOffsetPx = useMemo(() => {
    if (!hasInlineMedia || cursorRow < 0) return 0
    let above = 0
    for (const lineIdx of screenMedia.byLine.keys()) {
      if (lineIdx < cursorRow) above += stripHeightPx
    }
    return above
  }, [hasInlineMedia, cursorRow, screenMedia.byLine, stripHeightPx])

  const lines = useMemo(() => {
    if (fullScreenText === undefined || !plainLines) return null
    let pen: Pen = {}
    const plain = plainLines
    if (!props.fill) {
      const masked = redact ? maskScreenSecrets(plain, screenCols) : null
      return masked ? redactForStream(masked.join('\n')) : plain.join('\n')
    }
    const blurPerLine = redact ? screenSecretRanges(plain, screenCols) : null
    const lineHighlights = classifyScreenLines(plain)
    const screenLinks = findScreenLinks(plain, screenCols, props.cwd)
    const cached = LINE_CACHES.get(props.sessionRef)
    const prev =
      cached && cached.cwd === props.cwd && cached.pictures === pictures ? cached.byKey : null
    const next = new Map<string, CachedLine>()
    rememberLines(props.sessionRef, { cwd: props.cwd, pictures, byKey: next })
    const out: React.ReactNode[] = []
    fullScreenText.split('\n').forEach((line, i) => {
      const hl = lineHighlights[i]
      const blur = blurPerLine?.[i] ?? []
      const absLine = findHistory - back - prefixLines.length + i
      const activeCol =
        activeFindMatch && activeFindMatch.line === absLine ? activeFindMatch.col : undefined
      const cacheKey = `${JSON.stringify(pen)}\u0000${hl ? `${hl.kind}|${hl.tone}|${hl.edge}` : ''}\u0000${blur.join(',')}\u0000${findNeedle}\u0000${activeCol ?? ''}\u0000${screenLinks[i].map((l) => `${l.start}-${l.end}:${l.href}`).join(' ')}\u0000${line}`
      const hit = next.get(cacheKey) ?? prev?.get(cacheKey)
      let spans: React.ReactNode[]
      if (hit) {
        next.set(cacheKey, hit)
        pen = hit.pen
        spans = hit.spans
      } else {
        const parsed = parseAnsi(line, pen)
        pen = parsed.pen
        let runs = parsed.runs
        if (hl) {
          runs = parsed.runs.slice()
          while (runs.length > 0 && /^\s*$/.test(runs[runs.length - 1].text)) runs.pop()
          if (runs.length > 0) {
            const last = runs[runs.length - 1]
            runs[runs.length - 1] = { ...last, text: last.text.replace(/\s+$/, '') }
          }
        }
        const text = runs.map((run) => run.text).join('')
        spans = lineSpans(
          runs,
          screenLinks[i],
          pictures,
          findInlineHighlights(text),
          blur,
          findLineMatches(text, findNeedle, activeCol)
        )
        next.set(cacheKey, { pen, spans })
      }
      out.push(
        <div
          key={i}
          className="agent-screen-line"
          data-hl-kind={hl?.kind}
          data-hl-tone={hl?.tone}
          data-hl-edge={hl?.edge}
        >
          {spans}
        </div>
      )
      const lineMedia = hasInlineMedia ? screenMedia.byLine.get(i) : undefined
      if (lineMedia) {
        out.push(
          <TerminalInlineMedia
            key={`m-${lineMedia[0]}`}
            paths={lineMedia}
            heightPx={stripHeightPx}
            onOpenImage={onOpenImage}
            onOpenVideo={onOpenVideo}
            onFail={onMediaFail}
          />
        )
      }
    })
    return out
  }, [
    fullScreenText,
    plainLines,
    screenCols,
    props.fill,
    props.cwd,
    props.sessionRef,
    redact,
    pictures,
    findNeedle,
    activeFindMatch,
    findHistory,
    back,
    prefixLines.length,
    hasInlineMedia,
    screenMedia.byLine,
    stripHeightPx,
    onOpenImage,
    onOpenVideo,
    onMediaFail
  ])

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || !props.fill) return
    if (prependAnchorRef.current !== null) {
      const delta = box.scrollHeight - prependAnchorRef.current
      prependAnchorRef.current = null
      if (delta > 0) box.scrollTop += delta
      return
    }
    if (!scrolledUpRef.current) {
      box.scrollTop = box.scrollHeight
    }
  }, [props.fill, prefixLines.length, screenText, hasInlineMedia])

  if (!screen) return null

  return (
    <div
      ref={wrapRef}
      className="agent-screen-wrap"
      data-fill={props.fill || undefined}
      data-scaled={(props.fill && fitted === false) || undefined}
      data-thread-find={props.fill || undefined}
    >
      {props.fill && (
        <ThreadFindBar
          open={findOpen}
          query={findQuery}
          onQueryChange={setFindQuery}
          total={findResult?.matches.length ?? 0}
          activeIndex={findIndex}
          onNext={() => stepFind(1)}
          onPrev={() => stepFind(-1)}
          onClose={closeFind}
          focusSignal={findFocusSignal}
        />
      )}
      <div
        ref={boxRef}
        className="agent-screen"
        role="textbox"
        tabIndex={0}
        aria-label="Live view of this agent"
        data-controlling={controlling || undefined}
        data-zoomed={view.scale > 1 || undefined}
        data-cmd={cmdHeld || undefined}
        data-hover-open={(props.fill && hoverOpenLinks) || undefined}
        data-term-zoom={props.fill || undefined}
        data-hl-on={props.fill || undefined}
        data-dropping={dropping || undefined}
        title={controlling || props.fill ? undefined : 'Click to type into this agent.'}
        onDoubleClick={() => setMode(true)}
        onFocus={() => setMode(true)}
        onBlur={() => setMode(false)}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          hoverOpen.cancel()
          const link = e.metaKey ? linkAt(e.target) : null
          if (!link?.dataset.href) return
          e.preventDefault()
          openTerminalLink(link.dataset.link, link.dataset.href, e.shiftKey)
        }}
        onContextMenu={(e) => {
          hoverOpen.cancel()
          const link = linkAt(e.target)
          if (link?.dataset.link === 'url' && link.dataset.href) void linkMenu(e, link.dataset.href)
        }}
        onDragOver={(e) => {
          if (!props.fill) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'copy'
          setDropping(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
        }}
        onDrop={onDrop}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          lightWholeLink(boxRef.current, null)
          hoverOpen.leave()
        }}
        onWheel={hoverOpen.leave}
        onScroll={(e) => {
          if (!props.fill || screen?.alt) return
          const el = e.currentTarget
          const distFromBottom = el.scrollHeight - el.clientHeight - el.scrollTop
          const up = distFromBottom > 12
          if (up !== scrolledUpRef.current) {
            scrolledUpRef.current = up
            setScrolledUp(up)
            if (!up) {
              prefixCountRef.current = 0
              setPrefixLines([])
              refresh.current()
            }
          }
          if (up && el.scrollTop < 320) void loadOlderPage()
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => {
          drag.current = null
          selectingRef.current = false
        }}
        style={
          {
            '--cols': screen.cols,
            '--rows': screen.rows,
            '--fill-font': `${fontPx}px`
          } as React.CSSProperties
        }
      >
        <span className="agent-screen-zoom" data-shown={zoomShown || undefined} aria-hidden>
          {badge ?? `${Math.round(view.scale * 100)}%`}
        </span>
        <div
          ref={glassRef}
          className="agent-screen-glass"
          data-has-inline-media={hasInlineMedia || prefixLines.length > 0 || undefined}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          {lines}
          {screen.cursor && screen.cursor.y < screen.rows && (
            <span
              className="agent-screen-cursor"
              data-live={controlling || undefined}
              style={{
                left: `${screen.cursor.x * 0.602}em`,
                top:
                  inlineOffsetPx > 0
                    ? `calc(${cursorRow} * var(--line) + ${inlineOffsetPx}px)`
                    : `calc(${cursorRow} * var(--line))`
              }}
            />
          )}
        </div>
        <HoverOpenPill state={hoverOpen.state} />
      </div>
      {(back > 0 || scrolledUp) && (
        <Button variant="bare" className="agent-screen-live" onClick={() => scrollTo(0)}>
          <ArrowDown size={12} />
          Back to live
        </Button>
      )}
      {showDockedMedia && (
        <TerminalDockedMedia
          paths={screenMedia.all}
          heightPx={MEDIA_STRIP_PX[mediaSize].docked}
          collapsed={dockedCollapsed}
          onToggleCollapse={() => setDockedCollapsed((v) => !v)}
          onDismiss={() => setDockedDismissed({ ref: props.sessionRef, key: dockedKey })}
          onOpenImage={onOpenImage}
          onOpenVideo={onOpenVideo}
          onFail={onMediaFail}
        />
      )}
      {mediaViewer}
      {player && (
        <div className="agent-screen-player" data-kind={player.kind}>
          <div className="agent-screen-player-head">
            <span className="agent-screen-player-name" title={player.path}>
              {player.path.split('/').pop()}
            </span>
            <span className="agent-screen-player-actions">
              <Button
                variant="bare"
                title="Show in Finder"
                aria-label="Show in Finder"
                onClick={() => void window.api.openPath(player.path)}
              >
                <FolderOpen size={13} />
              </Button>
              <CopyButton
                text={player.path}
                label="Copy path"
                className="agent-screen-player-copy"
              />
              <Button variant="bare" aria-label="Close player" onClick={() => setPlayer(null)}>
                <X size={13} />
              </Button>
            </span>
          </div>
          <MediaPlayer
            key={player.path}
            src={window.api.mediaUrl(player.path)}
            path={player.path}
            kind={player.kind}
            playRequestId={1}
          />
        </div>
      )}
      {props.onHide && (
        <Button
          variant="bare"
          className="agent-screen-hide"
          title="Hide terminal"
          aria-label="Hide terminal"
          onClick={props.onHide}
        >
          <EyeOff size={13} strokeWidth={2} />
        </Button>
      )}
      {(sendFailed || (props.fill ? back > 0 || scrolledUp : controlling)) && (
        <p className="agent-screen-hint" data-failed={sendFailed || undefined}>
          {sendFailed
            ? "Couldn't reach this agent. Click outside, then try again."
            : props.fill
              ? back > 0
                ? `Scrolled up ${back} lines. Type anything to jump back.`
                : 'Scrolled up. Type anything to jump back.'
              : 'Typing goes to this agent. Click outside to stop.'}
        </p>
      )}
    </div>
  )
})
