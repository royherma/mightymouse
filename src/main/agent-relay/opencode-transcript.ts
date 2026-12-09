import Database from 'better-sqlite3'
import { statSync } from 'fs'
import { join } from 'path'
import { BUSY_MAX_MS } from '../../shared/relay-status'
import type { AgentTranscriptTurn } from '../../shared/types'
import type { TranscriptSession } from './session-transcript'

const START_SKEW_MS = 60_000
const TEXT_MAX = 4000
const TOOL_DETAIL_MAX = 80
const FINISH_TOOL_CALLS = 'tool-calls'

export type OpencodeFacts = {
  title?: string
  model?: string
  busySince?: number
  lastActivityAt?: number
  lastTurnEndedAt?: number
  compactingSince?: number
}

type Cached = { stamp: string; turns: AgentTranscriptTurn[] }
const cache = new Map<string, Cached>()
const factsCache = new Map<string, { stamp: string; facts: OpencodeFacts }>()

function stampOf(dbPath: string): string | null {
  try {
    const parts = [dbPath, `${dbPath}-wal`].map((p) => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    })
    return statSync(dbPath) ? parts.join(':') : null
  } catch {
    return null
  }
}

function toolLine(part: { tool?: string; state?: { input?: Record<string, unknown>; title?: string } }): string {
  const input = part.state?.input ?? {}
  const detail = [input.filePath, input.command, input.pattern, input.url, input.description, part.state?.title].find(
    (v): v is string => typeof v === 'string' && v.length > 0
  )
  return detail ? `${part.tool}: ${detail.replace(/\s+/g, ' ').slice(0, TOOL_DETAIL_MAX)}` : String(part.tool ?? 'tool')
}

function parse(db: Database.Database, session: TranscriptSession): AgentTranscriptTurn[] {
  const since = session.since ?? 0
  const rows = db
    .prepare('SELECT id, time_created FROM session WHERE directory = ? AND parent_id IS NULL AND time_created >= ?')
    .all(session.cwd, since - START_SKEW_MS) as { id: string; time_created: number }[]
  if (!rows.length) return []
  const row = rows.reduce((a, b) => (Math.abs(b.time_created - since) < Math.abs(a.time_created - since) ? b : a))
  const messages = db
    .prepare('SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id')
    .all(row.id) as { id: string; time_created: number; data: string }[]
  const partsByMessage = new Map<string, string[]>()
  const parts = db
    .prepare('SELECT message_id, data FROM part WHERE session_id = ? ORDER BY time_created, id')
    .all(row.id) as { message_id: string; data: string }[]
  for (const p of parts) {
    const list = partsByMessage.get(p.message_id) ?? []
    list.push(p.data)
    partsByMessage.set(p.message_id, list)
  }
  const turns: AgentTranscriptTurn[] = []
  for (const m of messages) {
    let info: { role?: string; error?: { data?: { message?: string }; name?: string } }
    try {
      info = JSON.parse(m.data)
    } catch {
      continue
    }
    const role = info.role === 'user' ? 'you' : 'agent'
    const at = m.time_created
    for (const raw of partsByMessage.get(m.id) ?? []) {
      let part: { type?: string; text?: string; synthetic?: boolean; tool?: string; state?: { input?: Record<string, unknown>; title?: string } }
      try {
        part = JSON.parse(raw)
      } catch {
        continue
      }
      if (part.type === 'text' && part.text?.trim() && !part.synthetic) {
        turns.push({ role, at, text: part.text.trim().slice(0, TEXT_MAX) })
      } else if (part.type === 'tool') {
        turns.push({ role: 'tool', at, text: toolLine(part) })
      }
    }
    const error = info.error?.data?.message ?? info.error?.name
    if (error) turns.push({ role: 'agent', at, text: error.slice(0, TEXT_MAX) })
  }
  return turns
}

export function readOpencodeTranscript(session: TranscriptSession, home: string): AgentTranscriptTurn[] | undefined {
  if (!(session.facts?.agent ?? '').toLowerCase().includes('opencode') || !session.cwd) return undefined
  const dbPath = join(home, '.local', 'share', 'opencode', 'opencode.db')
  const stamp = stampOf(dbPath)
  if (!stamp) return []
  const key = `${dbPath}|${session.cwd}|${session.since ?? 0}`
  const hit = cache.get(key)
  if (hit?.stamp === stamp) return hit.turns
  let db: Database.Database | undefined
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
    const turns = parse(db, session)
    cache.set(key, { stamp, turns })
    return turns
  } catch {
    return []
  } finally {
    db?.close()
  }
}

type OpencodeSessionRow = {
  id: string
  title?: string
  time_created: number
  time_updated?: number
  time_compacting?: number | null
}

type OpencodeMsgInfo = {
  role?: string
  finish?: string | null
  modelID?: string
  time?: { created?: number; completed?: number }
  error?: unknown
}

function parseFacts(db: Database.Database, session: TranscriptSession): OpencodeFacts {
  const since = session.since ?? 0
  const rows = db
    .prepare('SELECT * FROM session WHERE directory = ? AND parent_id IS NULL AND time_created >= ?')
    .all(session.cwd, since - START_SKEW_MS) as OpencodeSessionRow[]
  if (!rows.length) return {}
  const row = rows.reduce((a, b) => (Math.abs(b.time_created - since) < Math.abs(a.time_created - since) ? b : a))
  const out: OpencodeFacts = {}
  const title = row.title?.trim()
  if (title) out.title = title
  if (typeof row.time_compacting === 'number' && row.time_compacting > 0 && Date.now() - row.time_compacting < BUSY_MAX_MS) {
    out.compactingSince = row.time_compacting
  }
  const msgs = db
    .prepare('SELECT time_created, data FROM message WHERE session_id = ? ORDER BY time_created DESC, id DESC LIMIT 12')
    .all(row.id) as { time_created: number; data: string }[]
  let latest: { at: number; info: OpencodeMsgInfo } | undefined
  let lastUserAt: number | undefined
  for (const m of msgs) {
    let info: OpencodeMsgInfo
    try {
      info = JSON.parse(m.data) as OpencodeMsgInfo
    } catch {
      continue
    }
    if (!latest) latest = { at: m.time_created, info }
    if (!out.model && typeof info.modelID === 'string' && info.modelID.trim()) out.model = info.modelID.trim()
    if (lastUserAt === undefined && info.role === 'user') lastUserAt = info.time?.created ?? m.time_created
  }
  if (!latest) return out
  const { at, info } = latest
  const updatedAt = Math.max(row.time_updated ?? 0, at)
  const working =
    info.role === 'user' ||
    (info.role === 'assistant' && !info.error && (!info.time?.completed || info.finish === FINISH_TOOL_CALLS))
  if (working && Date.now() - updatedAt < BUSY_MAX_MS) {
    out.busySince = lastUserAt ?? info.time?.created ?? at
    out.lastActivityAt = updatedAt
  } else {
    out.lastTurnEndedAt = info.time?.completed ?? updatedAt
  }
  return out
}

export function opencodeFacts(session: TranscriptSession, home: string): OpencodeFacts | undefined {
  if (!(session.facts?.agent ?? '').toLowerCase().includes('opencode') || !session.cwd) return undefined
  const dbPath = join(home, '.local', 'share', 'opencode', 'opencode.db')
  const stamp = stampOf(dbPath)
  if (!stamp) return undefined
  const key = `${dbPath}|${session.cwd}|${session.since ?? 0}`
  const hit = factsCache.get(key)
  if (hit?.stamp === stamp) return hit.facts
  let db: Database.Database | undefined
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
    const facts = parseFacts(db, session)
    factsCache.set(key, { stamp, facts })
    return facts
  } catch {
    return hit?.facts
  } finally {
    db?.close()
  }
}
