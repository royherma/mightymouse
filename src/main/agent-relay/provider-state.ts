import { existsSync, watch, type FSWatcher } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { ACTIVITY_MAX_MS, BUSY_MAX_MS } from '../../shared/relay-status'
import { antigravityFacts, clearAntigravityFactsCache } from './antigravity-transcript'
import { codexThreadFor, codexThreadRows } from './codex-threads'
import { cursorFacts } from './cursor-transcript'
import { grokFacts } from './grok-transcript'
import { liveAgentSessions, syncAgentSessionActivity, type AgentSession } from './mcp/http-listener'
import { opencodeFacts } from './opencode-transcript'

export interface ProviderFacts {
  title?: string
  model?: string
  busySince?: number
  lastActivityAt?: number
  lastTurnEndedAt?: number
  compactingSince?: number
}

const DEBOUNCE_MS = 300
const POLL_MS = 10_000
const AGY_SUMMARY_PREFIX = 'conversation_summaries.db'
const OPENCODE_DB_PREFIX = 'opencode.db'

let watchers: FSWatcher[] = []
let pollTimer: NodeJS.Timeout | null = null

export function providerFacts(session: AgentSession, home = homedir()): ProviderFacts | undefined {
  if (session.staleSince !== undefined) return undefined
  const agent = session.facts?.agent?.toLowerCase() ?? ''
  if (agent === 'antigravity') return antigravityFacts(session, home)
  if (agent.includes('opencode')) return opencodeFacts(session, home)
  if (agent.includes('cursor')) return cursorFacts(session, home)
  if (agent.includes('grok')) return grokFacts(session, home)
  if (agent.includes('codex')) {
    const chat = session.sessionId ? codexThreadFor(session.sessionId) : undefined
    if (!chat) return undefined
    return {
      title: chat.stated,
      busySince: chat.busySince,
      lastActivityAt: chat.lastActivityAt,
      lastTurnEndedAt: chat.lastTurnEndedAt
    }
  }
  return undefined
}

function isFileBackedAgent(session: AgentSession): boolean {
  const agent = session.facts?.agent?.toLowerCase() ?? ''
  return agent === 'antigravity' || agent.includes('opencode') || agent.includes('cursor') || agent.includes('codex') || agent.includes('grok')
}

function liveActivityAt(
  session: AgentSession,
  busySince: number,
  lastActivityAt: number | undefined,
  now: number
): number {
  const active = lastActivityAt ?? busySince
  if (now - active < ACTIVITY_MAX_MS / 2 || now - active >= BUSY_MAX_MS) return active
  const prev = session.lastActivityAt ?? active
  return now - prev >= ACTIVITY_MAX_MS / 2 ? now : prev
}

export function syncProviderStates(home = homedir()): boolean {
  const live = liveAgentSessions()
  const now = Date.now()
  let anyChanged = false
  const hasCodex = live.some((s) => (s.facts?.agent?.toLowerCase() ?? '').includes('codex'))
  const codexById = hasCodex ? new Map(codexThreadRows().map((r) => [r.sessionId, r])) : new Map()
  for (const session of live) {
    const agent = session.facts?.agent?.toLowerCase() ?? ''
    if (agent.includes('codex')) {
      const chat = session.sessionId ? codexById.get(session.sessionId) : undefined
      if (!chat) continue
      const lastActivityAt =
        chat.busySince !== undefined
          ? liveActivityAt(session, chat.busySince, chat.lastActivityAt, now)
          : chat.lastActivityAt
      if (
        syncAgentSessionActivity(
          { sessionId: session.sessionId, pid: session.facts?.pid },
          { busySince: chat.busySince, lastActivityAt, lastTurnEndedAt: chat.lastTurnEndedAt }
        )
      ) {
        anyChanged = true
      }
      continue
    }
    const facts = providerFacts(session, home)
    if (!facts) continue
    if (
      facts.busySince === undefined &&
      facts.lastActivityAt === undefined &&
      facts.lastTurnEndedAt === undefined &&
      facts.compactingSince === undefined
    ) {
      continue
    }
    const lastActivityAt =
      facts.busySince !== undefined
        ? liveActivityAt(session, facts.busySince, facts.lastActivityAt, now)
        : facts.lastActivityAt
    if (
      syncAgentSessionActivity(
        { sessionId: session.sessionId, pid: session.facts?.pid },
        {
          busySince: facts.busySince,
          lastActivityAt,
          lastTurnEndedAt: facts.lastTurnEndedAt,
          compactingSince: facts.compactingSince
        }
      )
    ) {
      anyChanged = true
    }
  }
  return anyChanged
}

export function watchProviderStates(onChange: () => void, home = homedir()): void {
  for (const w of watchers) w.close()
  watchers = []
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }

  let timer: NodeJS.Timeout | null = null
  const fire = (clearAgy = false): void => {
    if (clearAgy) clearAntigravityFactsCache()
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      const changed = syncProviderStates(home)
      if (changed) onChange()
    }, DEBOUNCE_MS)
  }

  const dirs: Array<{ dir: string; recursive: boolean; match: (name: string) => boolean; clearAgy?: boolean }> = [
    {
      dir: join(home, '.gemini', 'antigravity-cli'),
      recursive: false,
      match: (name) => name.startsWith(AGY_SUMMARY_PREFIX),
      clearAgy: true
    },
    {
      dir: join(home, '.local', 'share', 'opencode'),
      recursive: false,
      match: (name) => name.startsWith(OPENCODE_DB_PREFIX)
    },
    {
      dir: join(home, '.cursor', 'chats'),
      recursive: true,
      match: (name) => name.endsWith('.db') || name.endsWith('.db-wal')
    },
    {
      dir: join(home, '.grok', 'agent-host', 'sessions'),
      recursive: true,
      match: (name) => name === 'meta.json' || name === 'usage.json' || name.endsWith('.sqlite') || name.endsWith('.sqlite-wal')
    }
  ]

  for (const spec of dirs) {
    if (!existsSync(spec.dir)) continue
    try {
      const w = watch(spec.dir, { recursive: spec.recursive, persistent: false }, (_e, name) => {
        if (!name || spec.match(String(name))) fire(spec.clearAgy)
      })
      w.on('error', () => undefined)
      watchers.push(w)
    } catch {
      continue
    }
  }

  // Fallback poll covers WAL writes or provider dirs created after app startup.
  pollTimer = setInterval(() => {
    if (!liveAgentSessions().some(isFileBackedAgent)) return
    if (syncProviderStates(home)) onChange()
  }, POLL_MS)
  pollTimer.unref()

  syncProviderStates(home)
}
