import { context } from '../platform'
import { isOwnBundleId } from '../../shared/app-context'
import { forRanking, readScreenContext, type ScreenContext } from './screen-context'

const MOMENTUM_WINDOW_MS = 10 * 60_000
const MAX_RECENT_ITEMS = 6
const MAX_TALK_CHARS = 140
const SCREEN_READ_DEBOUNCE_MS = 450

interface TalkEntry {
  ts: number
  text: string
  sentTo: string
}

interface ScreenEntry {
  ts: number
  key: string
  line: string
}

export interface RecentContextSnapshot {
  recentTalks: string[]
  recentScreens: string[]
}

const talks: TalkEntry[] = []
const screens: ScreenEntry[] = []
let unsubFrontmost: (() => void) | null = null
let debounceTimer: NodeJS.Timeout | null = null

function formatAgo(ts: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ts) / 1000))
  if (sec < 60) return `${sec}s ago`
  return `${Math.round(sec / 60)}m ago`
}

export function recordRecentTalk(text: string, sentTo: string): void {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean || !sentTo) return
  talks.push({
    ts: Date.now(),
    text: clean.length > MAX_TALK_CHARS ? `${clean.slice(0, MAX_TALK_CHARS - 1)}…` : clean,
    sentTo
  })
  while (talks.length > MAX_RECENT_ITEMS) talks.shift()
}

export function recordRecentScreen(ctx: ScreenContext | null): void {
  if (!ctx) return
  const line = forRanking(ctx)
  if (!line) return
  const key = `${ctx.appName}|${ctx.url || ctx.title}`
  const last = screens[screens.length - 1]
  if (last && last.key === key) {
    last.ts = Date.now()
    return
  }
  screens.push({ ts: Date.now(), key, line })
  while (screens.length > MAX_RECENT_ITEMS) screens.shift()
}

export function startRecentContextTracker(): void {
  if (unsubFrontmost) return
  unsubFrontmost = context.onFrontmostAppChange((bundleId, spawnEcho) => {
    if (spawnEcho || !bundleId || isOwnBundleId(bundleId)) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void readScreenContext().then((ctx) => recordRecentScreen(ctx))
    }, SCREEN_READ_DEBOUNCE_MS)
  })
}

export function stopRecentContextTracker(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (unsubFrontmost) {
    unsubFrontmost()
    unsubFrontmost = null
  }
}

export function snapshotRecentContext(now = Date.now()): RecentContextSnapshot {
  const cutoff = now - MOMENTUM_WINDOW_MS
  return {
    recentTalks: talks
      .filter((t) => t.ts >= cutoff)
      .map((t) => `${formatAgo(t.ts, now)} [${t.sentTo}]: ${t.text}`),
    recentScreens: screens
      .filter((s) => s.ts >= cutoff)
      .map((s) => `${formatAgo(s.ts, now)}: ${s.line}`)
  }
}
