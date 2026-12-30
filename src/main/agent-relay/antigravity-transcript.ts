import Database from 'better-sqlite3'
import { execFile, execFileSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { basename, join } from 'path'
import { BUSY_MAX_MS } from '../../shared/relay-status'
import type { AgentTranscriptTurn } from '../../shared/types'
import type { TranscriptSession } from './session-transcript'

type Field = { f: number; v: bigint | Buffer }

const STEP_USER = 14
const STEP_MODEL = 15
const TEXT_MAX = 4000
const DETAIL_MAX = 160
const DETAIL_KEYS = ['CommandLine', 'command', 'AbsolutePath', 'TargetFile', 'FilePath', 'Path', 'Query', 'Url', 'query']

function fields(b: Buffer): Field[] {
  const out: Field[] = []
  let i = 0
  const varint = (): bigint => {
    let r = 0n
    let s = 0n
    while (i < b.length) {
      const c = b[i++]
      r |= BigInt(c & 127) << s
      s += 7n
      if (!(c & 128)) break
    }
    return r
  }
  while (i < b.length) {
    const key = Number(varint())
    const f = key >> 3
    const wire = key & 7
    if (wire === 0) out.push({ f, v: varint() })
    else if (wire === 2) {
      const len = Number(varint())
      if (len < 0 || i + len > b.length) return out
      out.push({ f, v: b.subarray(i, i + len) })
      i += len
    } else if (wire === 1) i += 8
    else if (wire === 5) i += 4
    else return out
  }
  return out
}

const sub = (b: Buffer, f: number): Buffer | undefined => {
  const hit = fields(b).find((x) => x.f === f && Buffer.isBuffer(x.v))
  return hit?.v as Buffer | undefined
}
const str = (b: Buffer | undefined, f: number): string => sub(b ?? Buffer.alloc(0), f)?.toString('utf8') ?? ''

function stepMs(payload: Buffer): number {
  const seconds = fields(sub(sub(payload, 5) ?? Buffer.alloc(0), 1) ?? Buffer.alloc(0)).find((x) => x.f === 1)?.v
  return typeof seconds === 'bigint' ? Number(seconds) * 1000 : 0
}

function toolLine(call: Buffer): string {
  const name = str(call, 2)
  if (!name) return ''
  let detail = ''
  try {
    const args = JSON.parse(str(call, 3)) as Record<string, unknown>
    const key = DETAIL_KEYS.find((k) => typeof args[k] === 'string' && args[k])
    detail = key ? String(args[key]).replace(/\s+/g, ' ').slice(0, DETAIL_MAX) : ''
  } catch {
    detail = ''
  }
  return detail ? `${name} · ${detail}` : name
}

function turnsOf(dbPath: string): AgentTranscriptTurn[] {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const rows = db
      .prepare('select step_type t, step_payload p from steps where step_type in (?, ?) order by idx')
      .all(STEP_USER, STEP_MODEL) as { t: number; p: Buffer }[]
    const turns: AgentTranscriptTurn[] = []
    for (const { t, p } of rows) {
      const at = stepMs(p)
      if (t === STEP_USER) {
        const text = str(sub(p, 19), 2).trim()
        if (text) turns.push({ role: 'you', at, text: text.slice(0, TEXT_MAX) })
        continue
      }
      const body = sub(p, 20)
      if (!body) continue
      const text = str(body, 1).trim()
      if (text) turns.push({ role: 'agent', at, text: text.slice(0, TEXT_MAX) })
      for (const f of fields(body)) {
        if (f.f !== 7 || !Buffer.isBuffer(f.v)) continue
        const line = toolLine(f.v)
        if (line) turns.push({ role: 'tool', at, text: line })
      }
    }
    return turns
  } finally {
    db.close()
  }
}

const isAgyPid = new Map<string, boolean>()
const promptByPid = new Map<string, string>()
function runsAgy(session: TranscriptSession): boolean {
  const pid = session.facts?.agentPid
  if (!pid) return false
  const key = `${pid}:${session.since ?? 0}`
  const known = isAgyPid.get(key)
  if (known !== undefined) return known
  let agy = false
  try {
    const args = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }).trim()
    agy = basename(args.split(/\s+/)[0] ?? '') === 'agy'
    if (agy) {
      const rawPrompt = / -i ([\s\S]+)$/.exec(args)?.[1] ?? ''
      const textLine = rawPrompt
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l !== '' && !/^\/\S+\.(?:png|jpe?g|webp|gif|heic|pdf|mp4|mov)$/i.test(l))
      promptByPid.set(key, (textLine ?? '').slice(0, 200))
      convArgByPid.set(pid, /--conversation ([0-9a-f-]{36})/.exec(args)?.[1] ?? '')
    }
  } catch {
    agy = false
  }
  isAgyPid.set(key, agy)
  return agy
}

const CREATED = /(?:Created|Resuming) conversation ([0-9a-f-]{36})/
const OPEN_CONV = /\/antigravity-cli\/conversations\/([0-9a-f-]{36})\.db/
const convByPid = new Map<string, string>()
const OPEN_FILES_TTL_MS = 30_000
const OPEN_FILES_UNLINKED_TTL_MS = 15_000
const openFilesByPid = new Map<string, { at: number; out: string }>()
const openFilesPending = new Set<string>()
function openFiles(pid: number, key: string): string {
  const hit = openFilesByPid.get(key)
  if (!hit) {
    const out = execFileSync('lsof', ['-p', String(pid), '-Fn'], { encoding: 'utf8', timeout: 3000 })
    openFilesByPid.set(key, { at: Date.now(), out })
    return out
  }
  const ttl = convByPid.has(key) ? OPEN_FILES_TTL_MS : OPEN_FILES_UNLINKED_TTL_MS
  if (Date.now() - hit.at >= ttl && !openFilesPending.has(key)) {
    openFilesPending.add(key)
    execFile('lsof', ['-p', String(pid), '-Fn'], { encoding: 'utf8', timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      openFilesPending.delete(key)
      openFilesByPid.set(key, { at: Date.now(), out: err ? hit.out : out })
    })
  }
  return hit.out
}
function holds(path: string, prompt: string): boolean {
  if (!prompt) return true
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true })
    try {
      return !!db.prepare('select 1 from steps where instr(step_payload, ?) > 0 limit 1').get(Buffer.from(prompt))
    } finally {
      db.close()
    }
  } catch {
    return false
  }
}

function conversationFromLog(pid: number, key: string, dir: string): string {
  try {
    const open = openFiles(pid, key)
    const held = OPEN_CONV.exec(open)?.[1]
    if (held) {
      convByPid.set(key, held)
      return held
    }
    const hit = convByPid.get(key)
    if (hit) return hit
    const log = open.split('\n').find((l) => /^n.*\/antigravity-cli\/log\/cli-.*\.log$/.test(l))?.slice(1)
    const text = log ? readFileSync(log, 'utf8') : ''
    // agy names its log by the second it started, so agents started together overwrite one log.
    const ours = text.includes(`process with pid ${pid}\n`)
    const matches = ours ? [...text.matchAll(new RegExp(CREATED.source, 'g'))] : []
    const found = held ?? matches.at(-1)?.[1]
    const id = found && holds(join(dir, `${found}.db`), promptByPid.get(key) ?? '') ? found : undefined
    if (id) convByPid.set(key, id)
    return id ?? ''
  } catch {
    return convByPid.get(key) ?? ''
  }
}

function newestDbForCwd(dir: string, cwd: string, since: number, prompt: string): string {
  let best = ''
  let bestAt = 0
  const needle = Buffer.from(`file://${cwd}`)
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.db')) continue
    const path = join(dir, name)
    const born = statSync(path).birthtimeMs
    if (born < since - 5000 || born < bestAt) continue
    try {
      const db = new Database(path, { readonly: true, fileMustExist: true })
      const row = db.prepare('select step_payload p from steps where idx = 0').get() as { p: Buffer } | undefined
      db.close()
      if (row?.p.includes(needle) && holds(path, prompt)) {
        best = path
        bestAt = born
      }
    } catch {
      continue
    }
  }
  return best
}

const cache = new Map<string, { mtime: number; turns: AgentTranscriptTurn[] }>()

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function pathFor(session: TranscriptSession, dir: string): string | undefined {
  const own = session.sessionId && CONVERSATION_ID.test(session.sessionId) ? join(dir, `${session.sessionId}.db`) : ''
  if (own && existsSync(own)) return own
  if (!runsAgy(session)) return undefined
  const pid = session.facts?.agentPid as number
  const key = `${pid}:${session.since ?? 0}`
  const id = conversationFromLog(pid, key, dir)
  return id ? join(dir, `${id}.db`) : session.cwd ? newestDbForCwd(dir, session.cwd, session.since ?? 0, promptByPid.get(key) ?? '') : ''
}

export function readAntigravityTranscript(session: TranscriptSession, home: string): AgentTranscriptTurn[] | undefined {
  const dir = join(home, '.gemini', 'antigravity-cli', 'conversations')
  if (!existsSync(dir)) return runsAgy(session) ? [] : undefined
  const path = pathFor(session, dir)
  if (path === undefined) return undefined
  if (!path || !existsSync(path)) return []
  const stamp = Math.max(statSync(path).mtimeMs, existsSync(`${path}-wal`) ? statSync(`${path}-wal`).mtimeMs : 0)
  const hit = cache.get(path)
  if (hit && hit.mtime === stamp) return hit.turns
  try {
    const turns = turnsOf(path)
    cache.set(path, { mtime: stamp, turns })
    return turns
  } catch {
    return hit?.turns ?? []
  }
}

const MODEL_LINE = /Propagating selected model override to backend: label="([^"]{1,60})"/g
const CASCADE_ACTIVE = new Set([
  'CASCADE_RUN_STATUS_RUNNING',
  'CASCADE_RUN_STATUS_BUSY',
  'CASCADE_RUN_STATUS_CANCELING'
])
const FACTS_TTL_MS = 5000
const factsCache = new Map<string, { at: number; stamp: string; facts: AntigravityFacts }>()
const logByPid = new Map<string, string>()

export type AntigravityFacts = {
  title?: string
  model?: string
  busySince?: number
  lastActivityAt?: number
  lastTurnEndedAt?: number
}

export function clearAntigravityFactsCache(): void {
  factsCache.clear()
}

function logPathFor(pid: number, key: string): string {
  const hit = logByPid.get(key)
  if (hit) return hit
  try {
    const open = openFiles(pid, key)
    const log = open.split('\n').find((l) => /^n.*\/antigravity-cli\/log\/cli-.*\.log$/.test(l))?.slice(1) ?? ''
    if (log && readFileSync(log, 'utf8').includes(`process with pid ${pid}\n`)) logByPid.set(key, log)
    return logByPid.get(key) ?? ''
  } catch {
    convArgByPid.set(pid, '')
    return ''
  }
}

function lastModel(log: string): string | undefined {
  if (!log) return undefined
  try {
    const all = [...readFileSync(log, 'utf8').matchAll(MODEL_LINE)]
    return all.at(-1)?.[1]
  } catch {
    return undefined
  }
}

function parseSqlTime(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const ms = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T'))
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

function summaryStamp(home: string): string {
  const base = join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db')
  return [base, `${base}-wal`]
    .map((p) => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    })
    .join(':')
}

type SummaryRow = {
  title?: string
  status?: string
  not_fully_idle?: number
  killed?: number
  last_modified_time?: string
  last_user_input_time?: string
}

function conversationMtime(home: string, conversation: string): number {
  const base = join(home, '.gemini', 'antigravity-cli', 'conversations', `${conversation}.db`)
  let latest = 0
  for (const p of [base, `${base}-wal`]) {
    try {
      const m = statSync(p).mtimeMs
      if (m > latest) latest = m
    } catch {
      continue
    }
  }
  return latest
}

function summaryOf(home: string, conversation: string): Omit<AntigravityFacts, 'model'> {
  try {
    const db = new Database(join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'), { readonly: true, fileMustExist: true })
    try {
      const row = db.prepare('select * from conversation_summaries where conversation_id = ?').get(conversation) as SummaryRow | undefined
      if (!row) return {}
      const out: Omit<AntigravityFacts, 'model'> = {}
      const title = row.title?.trim()
      if (title) out.title = title
      const modifiedAt = parseSqlTime(row.last_modified_time)
      const inputAt = parseSqlTime(row.last_user_input_time)
      const dbMtime = conversationMtime(home, conversation)
      const latest = Math.max(modifiedAt ?? 0, inputAt ?? 0, dbMtime)
      const running =
        !row.killed &&
        (CASCADE_ACTIVE.has(row.status ?? '') ||
          (row.not_fully_idle === 1 && latest > 0 && Date.now() - latest < BUSY_MAX_MS))
      if (running) {
        const start = inputAt ?? modifiedAt ?? (dbMtime || undefined)
        const active = latest || undefined
        if (start !== undefined) out.busySince = start
        if (active !== undefined) out.lastActivityAt = active
      } else if (modifiedAt !== undefined) {
        out.lastTurnEndedAt = modifiedAt
      }
      return out
    } finally {
      db.close()
    }
  } catch {
    return {}
  }
}

export function antigravityFacts(session: TranscriptSession, home: string): AntigravityFacts | undefined {
  if (session.facts?.agent?.toLowerCase() !== 'antigravity' || !runsAgy(session)) return undefined
  const pid = session.facts.agentPid as number
  const key = `${pid}:${session.since ?? 0}`
  const stamp = summaryStamp(home)
  const cached = factsCache.get(key)
  if (cached && cached.stamp === stamp && Date.now() - cached.at < FACTS_TTL_MS) return cached.facts
  const dir = join(home, '.gemini', 'antigravity-cli', 'conversations')
  const own = session.sessionId && CONVERSATION_ID.test(session.sessionId) ? session.sessionId : ''
  const fromLog = existsSync(dir) ? conversationFromLog(pid, key, dir) : ''
  const fromCwd =
    !own && !argConversation(pid) && !fromLog && session.cwd && existsSync(dir)
      ? basename(newestDbForCwd(dir, session.cwd, session.since ?? 0, promptByPid.get(key) ?? ''), '.db')
      : ''
  const conversation = own || argConversation(pid) || fromLog || fromCwd
  const summary = conversation ? summaryOf(home, conversation) : {}
  const facts: AntigravityFacts = {
    title: summary.title,
    model: lastModel(logPathFor(pid, key)),
    ...(summary.busySince !== undefined ? { busySince: summary.busySince } : {}),
    ...(summary.lastActivityAt !== undefined ? { lastActivityAt: summary.lastActivityAt } : {}),
    ...(summary.lastTurnEndedAt !== undefined ? { lastTurnEndedAt: summary.lastTurnEndedAt } : {})
  }
  if (conversation) factsCache.set(key, { at: Date.now(), stamp, facts })
  return facts
}

const convArgByPid = new Map<number, string>()
function argConversation(pid: number): string {
  const hit = convArgByPid.get(pid)
  if (hit !== undefined) return hit
  try {
    const args = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 })
    const id = /--conversation ([0-9a-f-]{36})/.exec(args)?.[1] ?? ''
    convArgByPid.set(pid, id)
    return id
  } catch {
    convArgByPid.set(pid, '')
    return ''
  }
}
