import Database from 'better-sqlite3'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { BUSY_MAX_MS } from '../../shared/relay-status'
import type { AgentSessionUsage, AgentTranscriptTurn } from '../../shared/types'
import type { TranscriptSession } from './session-transcript'

const START_SKEW_MS = 60_000
const TEXT_MAX = 4000
const TOOL_DETAIL_MAX = 80
const BLOB_ID_BYTES = 32
const MAX_PARSE_BYTES = 262_144
const CACHE_MAX = 64
const USER_QUERY = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/
const BLOB_PREFIX = 'agentKv:blob:'

export type GrokFacts = {
  title?: string
  model?: string
  busySince?: number
  lastActivityAt?: number
  lastTurnEndedAt?: number
}

interface GrokMeta {
  sessionId?: string
  createdAtMs?: number
  updatedAtMs?: number
  workspacePaths?: string[]
  latestRootBlobIdHex?: string
  title?: string
}

const turnsCache = new Map<string, { stamp: string; turns: AgentTranscriptTurn[] }>()
const factsCache = new Map<string, { stamp: string; facts: GrokFacts }>()

function setBounded<V>(cache: Map<string, V>, key: string, value: V): void {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

function stampOf(dir: string): string {
  return [
    join(dir, 'meta.json'),
    join(dir, 'usage.json'),
    join(dir, 'grok-session-model'),
    join(dir, 'session.sqlite'),
    join(dir, 'session.sqlite-wal')
  ]
    .map((p) => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    })
    .join(':')
}

function mtimeOf(dir: string): number {
  return Math.max(
    ...[join(dir, 'meta.json'), join(dir, 'session.sqlite'), join(dir, 'session.sqlite-wal')].map((p) => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    })
  )
}

function readMeta(dir: string): GrokMeta | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as GrokMeta
  } catch {
    return undefined
  }
}

function sessionDirFor(session: TranscriptSession, home: string): { dir: string; meta: GrokMeta } | undefined {
  const root = join(home, '.grok', 'agent-host', 'sessions')
  if (session.sessionId) {
    const direct = join(root, session.sessionId)
    const meta = readMeta(direct)
    if (meta && existsSync(join(direct, 'session.sqlite'))) return { dir: direct, meta }
  }
  if (!session.cwd || !existsSync(root)) return undefined
  const since = (session.since ?? 0) - START_SKEW_MS
  let best: { dir: string; meta: GrokMeta; at: number } | undefined
  try {
    for (const id of readdirSync(root)) {
      const dir = join(root, id)
      const meta = readMeta(dir)
      if (!meta || !meta.workspacePaths?.includes(session.cwd)) continue
      const at = meta.createdAtMs ?? 0
      if (at < since || !existsSync(join(dir, 'session.sqlite'))) continue
      if (!best || at > best.at) best = { dir, meta, at }
    }
  } catch {
    return undefined
  }
  return best ? { dir: best.dir, meta: best.meta } : undefined
}

function childIds(root: Buffer): string[] {
  const ids: string[] = []
  let i = 0
  const varint = (): number => {
    let n = 0
    let shift = 0
    while (i < root.length) {
      const b = root[i++]
      n += (b & 0x7f) * 2 ** shift
      if (!(b & 0x80)) break
      shift += 7
    }
    return n
  }
  while (i < root.length) {
    const tag = varint()
    const wire = tag & 7
    if (wire === 0) varint()
    else if (wire === 1) i += 8
    else if (wire === 2) {
      const len = varint()
      if (tag >> 3 === 1 && len === BLOB_ID_BYTES) ids.push(root.subarray(i, i + len).toString('hex'))
      i += len
    } else if (wire === 5) i += 4
    else break
  }
  return ids
}

function toolLine(part: { toolName?: string; args?: Record<string, unknown> }): string {
  const name = part.toolName ?? 'tool'
  const a = part.args ?? {}
  const detail = [a.command, a.path, a.file_path, a.target_file, a.relative_workspace_path, a.pattern, a.glob_pattern, a.query, a.url, a.description].find(
    (v): v is string => typeof v === 'string' && v.length > 0
  )
  return detail ? `${name} · ${detail.replace(/\s+/g, ' ').slice(0, TOOL_DETAIL_MAX)}` : name
}

function push(turns: AgentTranscriptTurn[], turn: AgentTranscriptTurn): void {
  const text = turn.text.trim().slice(0, TEXT_MAX)
  if (text) turns.push({ ...turn, text })
}

function sniffRole(head: string): string | undefined {
  return /^\{"role":"(system|user|assistant|tool)"/.exec(head)?.[1]
}

function parse(db: Database.Database, rootHex: string, createdAt: number, updatedAt: number): AgentTranscriptTurn[] {
  const get = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?')
  const peek = db.prepare('SELECT length(value) AS len, substr(CAST(value AS TEXT), 1, 96) AS head FROM cursorDiskKV WHERE key = ?')
  const root = get.get(`${BLOB_PREFIX}${rootHex}`) as { value: Buffer } | undefined
  if (!root?.value) return []
  const turns: AgentTranscriptTurn[] = []
  childIds(root.value).forEach((id, index) => {
    const key = `${BLOB_PREFIX}${id}`
    const info = peek.get(key) as { len: number; head: string } | undefined
    if (!info || info.len === 0 || info.len > MAX_PARSE_BYTES) return
    const role = sniffRole(info.head)
    if (role !== 'user' && role !== 'assistant') return
    const row = get.get(key) as { value: Buffer } | undefined
    if (!row?.value) return
    let msg: { role?: string; content?: unknown }
    try {
      msg = JSON.parse(row.value.toString('utf8')) as typeof msg
    } catch {
      return
    }
    const at = createdAt + index
    const parts = Array.isArray(msg.content) ? (msg.content as { type?: string; text?: string; toolName?: string; args?: Record<string, unknown> }[]) : []
    if (msg.role === 'user') {
      const text = typeof msg.content === 'string' ? msg.content : parts.map((p) => p.text ?? '').join('\n')
      const query = USER_QUERY.exec(text)
      if (query) push(turns, { role: 'you', at, text: query[1] })
      else if (!text.startsWith('<')) push(turns, { role: 'you', at, text })
      return
    }
    for (const part of parts) {
      if (part.type === 'text' && part.text) push(turns, { role: 'agent', at, text: part.text })
      else if (part.type === 'tool-call') push(turns, { role: 'tool', at, text: toolLine(part) })
    }
  })
  if (turns.length > 0 && updatedAt > turns[turns.length - 1].at) {
    turns[turns.length - 1] = { ...turns[turns.length - 1], at: updatedAt }
  }
  return turns
}

export function readGrokTranscript(session: TranscriptSession, home: string): AgentTranscriptTurn[] | undefined {
  const agent = (session.facts?.agent ?? '').toLowerCase()
  if (agent && !agent.includes('grok')) return undefined
  const found = sessionDirFor(session, home)
  if (!found?.meta.latestRootBlobIdHex) return undefined
  const stamp = stampOf(found.dir)
  const hit = turnsCache.get(found.dir)
  if (hit?.stamp === stamp) return hit.turns
  try {
    const db = new Database(join(found.dir, 'session.sqlite'), { readonly: true, fileMustExist: true })
    try {
      const turns = parse(
        db,
        found.meta.latestRootBlobIdHex,
        found.meta.createdAtMs ?? Date.now(),
        Math.max(found.meta.updatedAtMs ?? 0, mtimeOf(found.dir))
      )
      setBounded(turnsCache, found.dir, { stamp, turns })
      return turns
    } finally {
      db.close()
    }
  } catch {
    return hit?.turns
  }
}

export function formatGrokModel(id: string): string {
  const m = /^(grok|composer)-(.+)$/i.exec(id.trim())
  if (!m) return id.trim()
  const head = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()
  const tail = m[2].replace(/-/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase())
  return `${head} ${tail}`
}

function lastTurnEndedMs(dir: string): number {
  const file = join(dir, 'usage.json')
  if (!existsSync(file)) return 0
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      updatedAt?: string
      turns?: Array<{ endedAt?: string }>
    }
    const candidates = [parsed.updatedAt, ...(parsed.turns ?? []).map((t) => t.endedAt)]
      .map((s) => (s ? Date.parse(s) : NaN))
      .filter(Number.isFinite)
    return candidates.length > 0 ? Math.max(...candidates) : 0
  } catch {
    return 0
  }
}

export function grokFacts(session: TranscriptSession, home: string): GrokFacts | undefined {
  const agent = (session.facts?.agent ?? '').toLowerCase()
  if (!agent.includes('grok')) return undefined
  const found = sessionDirFor(session, home)
  if (!found) return undefined
  const stamp = stampOf(found.dir)
  const hit = factsCache.get(found.dir)
  if (hit?.stamp === stamp) return hit.facts
  const out: GrokFacts = {}
  if (found.meta.title?.trim()) out.title = found.meta.title.trim()
  const modelPath = join(found.dir, 'grok-session-model')
  if (existsSync(modelPath)) {
    const model = readFileSync(modelPath, 'utf8').trim()
    if (model) out.model = formatGrokModel(model)
  }
  const dbMtime = mtimeOf(found.dir)
  const endedAt = lastTurnEndedMs(found.dir)
  if (endedAt > 0 && endedAt >= dbMtime - 500) {
    out.lastTurnEndedAt = endedAt
    setBounded(factsCache, found.dir, { stamp, facts: out })
    return out
  }
  if (found.meta.latestRootBlobIdHex) {
    try {
      const db = new Database(join(found.dir, 'session.sqlite'), { readonly: true, fileMustExist: true })
      try {
        const get = db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?')
        const peek = db.prepare('SELECT length(value) AS len, substr(CAST(value AS TEXT), 1, 96) AS head FROM cursorDiskKV WHERE key = ?')
        const root = get.get(`${BLOB_PREFIX}${found.meta.latestRootBlobIdHex}`) as { value: Buffer } | undefined
        const ids = root?.value ? childIds(root.value) : []
        for (let i = ids.length - 1; i >= 0; i--) {
          const key = `${BLOB_PREFIX}${ids[i]}`
          const info = peek.get(key) as { len: number; head: string } | undefined
          if (!info || info.len === 0) continue
          const role = sniffRole(info.head)
          if (!role || role === 'system') continue
          let working = role === 'user' || role === 'tool'
          if (role === 'assistant' && info.len <= MAX_PARSE_BYTES) {
            const row = get.get(key) as { value: Buffer } | undefined
            if (row?.value) {
              try {
                const msg = JSON.parse(row.value.toString('utf8')) as { content?: unknown }
                const parts = Array.isArray(msg.content) ? (msg.content as { type?: string }[]) : []
                working = parts.length > 0 && parts.at(-1)?.type === 'tool-call'
              } catch {
                working = false
              }
            }
          }
          if (working && Date.now() - dbMtime < BUSY_MAX_MS) {
            out.busySince = dbMtime
            out.lastActivityAt = dbMtime
          } else if (dbMtime > 0) {
            out.lastTurnEndedAt = dbMtime
          }
          break
        }
      } finally {
        db.close()
      }
    } catch {
      return hit?.facts
    }
  }
  setBounded(factsCache, found.dir, { stamp, facts: out })
  return out
}

export function readGrokUsage(session: TranscriptSession, home: string): AgentSessionUsage | null {
  const agent = (session.facts?.agent ?? '').toLowerCase()
  if (agent && !agent.includes('grok')) return null
  const found = sessionDirFor(session, home)
  if (!found) return null
  const file = join(found.dir, 'usage.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      session?: { outputTokens?: number }
    }
    const output = parsed.session?.outputTokens ?? 0
    return output > 0 ? { output } : null
  } catch {
    return null
  }
}
