import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'fs'
import { open, type FileHandle } from 'fs/promises'
import { homedir } from 'os'
import { dirname, join } from 'path'
import { splitAgentMessage } from '../../shared/attachments'
import { CONFIG } from '../../shared/config'
import { PATHS } from '../store/paths'
import { readAntigravityTranscript } from './antigravity-transcript'
import { readOpencodeTranscript } from './opencode-transcript'
import { readCursorTranscript } from './cursor-transcript'
import { readGrokTranscript, readGrokUsage } from './grok-transcript'
import { agentLabel } from '../../shared/relay-status'
import {
  askedEnvs,
  commandPaths,
  DEPLOYS_KEPT,
  deploySegments,
  EDITS_KEPT,
  READS_KEPT,
  type SessionTouched
} from '../../shared/surfaces'
import type {
  AgentHelper,
  AgentSessionUsage,
  AgentToolUse,
  AgentTranscriptHeader,
  AgentTranscriptTurn
} from '../../shared/types'

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/
// One screenshot read is ~350KB of base64, so a byte window alone loses the opening message.
const HEAD_BYTES = 256 * 1024
const FIRST_READ_BYTES = 8 * 1024 * 1024
const KEPT_TURNS = 400
const MAX_TURNS = 60
const TEXT_MAX = 4000
const CURSORS_MAX = 64
const LAST_DETAIL_MAX = 240

const CONFIG_ROOTS_TTL_MS = 30_000
const configRootsByHome = new Map<string, { at: number; roots: string[] }>()

// Another Claude account (CLAUDE_CONFIG_DIR) writes transcripts outside ~/.claude; the shim records each such dir.
export function claudeConfigRoots(home: string): string[] {
  const cached = configRootsByHome.get(home)
  if (cached && Date.now() - cached.at < CONFIG_ROOTS_TTL_MS) return cached.roots
  const roots = [join(home, '.claude')]
  try {
    for (const line of readFileSync(join(home, '.claude', '.mm-config-dirs'), 'utf8').split('\n')) {
      if (line.startsWith('/')) roots.push(line.trim())
    }
  } catch {
    // No shim has recorded a non-default account yet.
  }
  try {
    for (const name of readdirSync(home)) {
      if (name.startsWith('.claude-')) roots.push(join(home, name))
    }
  } catch {
    // Home unreadable: the default account is all there is.
  }
  try {
    const logins = join(PATHS.ROOT, 'plan-logins')
    for (const name of readdirSync(logins)) if (name.startsWith('claude-')) roots.push(join(logins, name))
  } catch {
    // No second login added in this app.
  }
  const live = [...new Set(roots)].filter((root, i) => i === 0 || existsSync(join(root, 'projects')))
  configRootsByHome.set(home, { at: Date.now(), roots: live })
  return live
}

// Three cwd encodings are live on disk; trying one reads as "no transcript".
export function claudeTranscriptPaths(home: string, cwd: string, sessionId: string): string[] {
  if (!home || !cwd || !sessionId || !SAFE_ID.test(sessionId)) return []
  const slugs = [...new Set([/[^a-zA-Z0-9]/g, /[/_.]/g, /\//g].map((re) => cwd.replace(re, '-')))]
  return claudeConfigRoots(home).flatMap((root) =>
    slugs.map((slug) => join(root, 'projects', slug, `${sessionId}.jsonl`))
  )
}

export function claudeSessionIsRunning(home: string, sessionId: string): boolean {
  return claudeConfigRoots(home).some((root) => {
    let names: string[]
    try {
      names = readdirSync(join(root, 'sessions'))
    } catch {
      return false
    }
    return names.some((name) => {
      if (!/^\d+\.json$/.test(name)) return false
      try {
        const row = JSON.parse(readFileSync(join(root, 'sessions', name), 'utf8')) as { sessionId?: unknown }
        if (row.sessionId !== sessionId) return false
        process.kill(parseInt(name, 10), 0)
        return true
      } catch {
        return false
      }
    })
  })
}

// Codex puts the id in the FILENAME under a date dir, so the day must be walked.
export function codexTranscriptPath(home: string, sessionId: string, days = 14): string {
  if (!home || !sessionId || !SAFE_ID.test(sessionId)) return ''
  const root = join(home, '.codex', 'sessions')
  const suffix = `-${sessionId}.jsonl`
  for (let back = 0; back < days; back++) {
    const day = new Date(Date.now() - back * 86_400_000)
    const dir = join(
      root,
      String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0')
    )
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    const hit = names.find((n) => n.endsWith(suffix))
    if (hit) return join(dir, hit)
  }
  return ''
}

function readRange(path: string, from: number, to: number): Buffer {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(Math.max(0, to - from))
    readSync(fd, buf, 0, buf.length, from)
    return buf
  } finally {
    closeSync(fd)
  }
}

// Complete records only: the writer may be mid-line, so an unfinished tail is read next time.
function completeLines(buf: Buffer): { text: string; used: number } {
  const nl = buf.lastIndexOf(0x0a)
  const rest = buf.subarray(nl + 1).toString('utf8')
  if (rest.trim() !== '') {
    try {
      JSON.parse(rest)
      return { text: buf.toString('utf8'), used: buf.length }
    } catch {
      // Half-written record.
    }
  }
  return { text: buf.subarray(0, nl + 1).toString('utf8'), used: nl + 1 }
}

function lines(blob: string): unknown[] {
  const out: unknown[] = []
  for (const line of blob.split('\n')) {
    const t = line.trim()
    if (!t.startsWith('{')) continue
    try {
      out.push(JSON.parse(t))
    } catch {
      // A tailed file starts mid-line; the first record is expected to be junk.
    }
  }
  return out
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    const b = block as { type?: string; text?: string }
    if ((b?.type === 'text' || b?.type === 'input_text' || b?.type === 'output_text') && b.text) {
      parts.push(b.text)
    }
  }
  return parts.join('\n')
}

const DETAIL_MAX = 800

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return asRecord(JSON.parse(value))
    } catch {
      return null
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function str(input: Record<string, unknown> | null, key: string): string {
  const value = input?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

// Longest a value may run before it stops reading as a label and starts being a payload.
const FALLBACK_MAX = 120

// Checked in order, so the argument naming the SUBJECT wins over one naming the mode.
const SUBJECT_KEYS = [
  'command',
  'file_path',
  'path',
  'appPath',
  'pattern',
  'query',
  'q',
  'url',
  'skill',
  'subject',
  'prompt',
  'plan'
]

// Keys that say HOW rather than WHAT; surfacing one reads as the wrong answer.
const SKIP_KEYS = new Set([
  'description',
  'status',
  'activeForm',
  'limit',
  'max_results',
  'offset',
  'timeout',
  'timeout_ms',
  'pageSize',
  'replace_all',
  'run_in_background',
  'returnFormat',
  'messageFormat',
  'taskId',
  'messageId',
  'threadId',
  'simulatorId',
  'bundleId',
  'configuration'
])

function firstSubject(input: Record<string, unknown>): string {
  for (const key of SUBJECT_KEYS) {
    const hit = str(input, key)
    if (hit) return hit
  }
  return ''
}

// Last resort so a tool we have never seen still says something: the first short
// string it was called with, which is nearly always the thing being acted on.
function anyValue(input: Record<string, unknown>): string {
  for (const [key, value] of Object.entries(input)) {
    if (SKIP_KEYS.has(key)) continue
    const flat = Array.isArray(value) ? value.find((v) => typeof v === 'string') : value
    if (typeof flat === 'string' && flat.trim() && flat.length <= FALLBACK_MAX) {
      return flat.trim()
    }
  }
  return ''
}

// The argument that says what the call was FOR; a bare tool name is not a step.
function toolDetail(name: string, rawInput: unknown): string {
  const input = asRecord(rawInput)
  if (!input) return ''
  const described = str(input, 'description')
  // A status flip carries no subject of its own once the task is named elsewhere.
  if (name === 'TaskUpdate' || name === 'TaskCreate') {
    const label = str(input, 'subject') || str(input, 'activeForm')
    // A flip with no subject in the payload: the status IS the whole story,
    // and `(completed)` alone reads as a fragment missing its noun.
    const status = str(input, 'status').replace(/_/g, ' ')
    const head = label && status ? `${label} (${status})` : label || status
    if (head) return head.slice(0, DETAIL_MAX)
  }
  const subject = firstSubject(input) || anyValue(input)
  const body = described && subject ? `${described}\n${subject}` : subject || described
  return body.trim().slice(0, DETAIL_MAX)
}

function stepName(name: string, rawInput: unknown): string {
  const agent = /(^|_|\.)delegate$/.test(name) ? str(asRecord(rawInput), 'agent') : ''
  return agent ? `Asked ${agentLabel(agent) ?? agent}` : name
}

// What it DID between messages, so a long tool stretch is not a silent gap.
// `name` then the detail after a middot: the thread splits on it to show one
// readable line collapsed and the whole argument when opened.
function toolOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  for (const block of content) {
    const b = block as { type?: string; name?: string; input?: unknown }
    if (b?.type !== 'tool_use' || !b.name) continue
    const detail = toolDetail(b.name, b.input)
    const name = stepName(b.name, b.input)
    return detail ? `${name} \u00b7 ${detail}` : name
  }
  return ''
}

function stamp(value: unknown): number {
  if (typeof value === 'number') return value
  const at = Date.parse(String(value ?? ''))
  return Number.isFinite(at) ? at : 0
}

// Harness-injected blobs: rendering them makes turn one a wall of CLAUDE.md.
function isInjected(text: string): boolean {
  return (
    text.startsWith('<user_instructions>') ||
    text.startsWith('# AGENTS.md instructions for ') ||
    text.startsWith('<environment_context>') ||
    text.startsWith('<system-reminder>') ||
    text.startsWith('<task-notification>') ||
    text.startsWith('<command-name>') ||
    text.startsWith('<command-message>') ||
    text.startsWith('<local-command-') ||
    text.startsWith('[Image:') ||
    text.startsWith('Caveat: The messages below')
  )
}

function push(turns: AgentTranscriptTurn[], turn: AgentTranscriptTurn): void {
  const text = turn.text.trim().slice(0, TEXT_MAX)
  if (!text && !turn.files?.length) return
  const last = turns[turns.length - 1]
  if (last && last.role === turn.role && last.text === text && !turn.files?.length) return
  turns.push({ ...turn, text })
}

const SAID_MEDIA_PATH = /(?:^|[\s`(['"])((?:~|\/)[^\s`)\]'"]+\.(?:png|jpe?g|webp|gif|mp4|mov|m4v|webm))(?=$|[\s`)\]'"]|[.,:;](?:$|[\s`)\]'"]))/gim

function mediaNamedIn(body: string): string[] {
  const found = [...body.matchAll(SAID_MEDIA_PATH)].map((m) => (m[1].startsWith('~') ? join(homedir(), m[1].slice(1)) : m[1]))
  return [...new Set(found)].filter((p) => existsSync(p))
}

function pushSaid(turns: AgentTranscriptTurn[], role: 'you' | 'agent', at: number, body: string): void {
  if (role === 'agent') {
    const files = mediaNamedIn(body)
    return push(turns, files.length ? { role, at, text: body, files } : { role, at, text: body })
  }
  const { text, paths } = splitAgentMessage(body)
  push(turns, paths.length ? { role, at, text, files: paths } : { role, at, text })
}

type ToolTally = Map<string, AgentToolUse>
type Seen = { tally: ToolTally; touched: SessionTouched; usage: AgentSessionUsage; counted: Set<string> }
type Parse = (blob: string, turns: AgentTranscriptTurn[], seen: Seen) => void

const newSeen = (): Seen => ({
  tally: new Map(),
  touched: { edits: {}, reads: {}, deploys: [], asked: {} },
  usage: { output: 0 },
  counted: new Set()
})

type ClaudeUsage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }

// Claude writes one line per content block, each repeating the message's usage; count each message id once.
function noteClaudeUsage(seen: Seen, id: string | undefined, u: ClaudeUsage | undefined): void {
  if (!id || !u || seen.counted.has(id)) return
  seen.counted.add(id)
  seen.usage.output += u.output_tokens ?? 0
  seen.usage.context = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
}

type CodexTokens = {
  info?: { total_token_usage?: { output_tokens?: number }; last_token_usage?: { input_tokens?: number }; model_context_window?: number }
  rate_limits?: { primary?: { used_percent?: number } }
}

function noteCodexUsage(seen: Seen, p: CodexTokens): void {
  if (p.info?.total_token_usage) seen.usage.output = p.info.total_token_usage.output_tokens ?? seen.usage.output
  if (p.info?.last_token_usage) seen.usage.context = p.info.last_token_usage.input_tokens
  if (p.info?.model_context_window) seen.usage.contextWindow = p.info.model_context_window
  if (p.rate_limits?.primary?.used_percent !== undefined) seen.usage.planUsedPct = p.rate_limits.primary.used_percent
}

function toolKind(name: string, input: unknown, namespace?: string): Pick<AgentToolUse, 'kind' | 'name'> & { tool?: string } {
  const mcp = namespace?.startsWith('mcp__') ? [namespace.slice(5), name] : name.startsWith('mcp__') ? name.slice(5).split('__') : null
  if (mcp?.[0]) return { kind: 'app', name: mcp[0], tool: mcp.slice(1).join('__') || undefined }
  const args = asRecord(input)
  if (name === 'Skill' && str(args, 'skill')) return { kind: 'skill', name: str(args, 'skill') }
  if (name === 'Agent' || name === 'Task') return { kind: 'helper', name: str(args, 'subagent_type') || 'general-purpose' }
  return { kind: 'builtin', name }
}

function countTool({ tally, touched }: Seen, at: number, name: string, input: unknown, namespace?: string): void {
  noteTouched(touched, at, name, input)
  const found = toolKind(name, input, namespace)
  const key = `${found.kind}:${found.name}`
  const use = tally.get(key) ?? { kind: found.kind, name: found.name, calls: 0, lastAt: 0, lastDetail: '', tools: {} }
  use.calls++
  if (at >= use.lastAt) {
    use.lastAt = at
    use.lastDetail = toolDetail(name, input).split('\n')[0].slice(0, LAST_DETAIL_MAX)
  }
  if (found.tool) use.tools[found.tool] = (use.tools[found.tool] ?? 0) + 1
  tally.set(key, use)
}

const EDIT_PATH_KEY: Record<string, string> = {
  Edit: 'file_path',
  Write: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path'
}
const READ_PATH_KEY: Record<string, string> = { Read: 'file_path', Grep: 'path', Glob: 'path' }
const PATCHED_FILE = /^\*\*\* (?:Update|Add) File: (.+)$/gm

function keepLatest(seen: Record<string, number>, path: string, at: number, kept: number): void {
  if (!path || (!(path in seen) && Object.keys(seen).length >= kept)) return
  seen[path] = Math.max(seen[path] ?? 0, at)
}

function commandOf(args: Record<string, unknown> | null): string {
  const value = args?.command ?? args?.cmd
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ')
  return typeof value === 'string' ? value : ''
}

function noteTouched(touched: SessionTouched, at: number, name: string, input: unknown): void {
  const args = asRecord(input)
  const command = commandOf(args)
  const patch = command || (typeof input === 'string' ? input : '')
  const edited = EDIT_PATH_KEY[name]
    ? [str(args, EDIT_PATH_KEY[name])]
    : [...patch.matchAll(PATCHED_FILE)].map((m) => m[1].trim())
  const read = READ_PATH_KEY[name] ? [str(args, READ_PATH_KEY[name])] : commandPaths(command)
  for (const path of edited) keepLatest(touched.edits, path, at, EDITS_KEPT)
  for (const path of read) keepLatest(touched.reads, path, at, READS_KEPT)
  for (const segment of deploySegments(command)) {
    const again = touched.deploys.findIndex((d) => d.command === segment)
    if (again >= 0) touched.deploys.splice(again, 1)
    touched.deploys.push({ at, command: segment })
  }
  if (touched.deploys.length > DEPLOYS_KEPT) touched.deploys.splice(0, touched.deploys.length - DEPLOYS_KEPT)
}

function attachRecap(turns: AgentTranscriptTurn[], content: unknown): void {
  const recap = String(content ?? '').replace(/\s*\(disable recaps in \/config\)\s*$/, '').trim()
  const reply = turns.findLast((t) => t.role !== 'tool')
  if (!recap || reply?.role !== 'agent') return
  for (const t of turns) delete t.recap
  reply.recap = recap
}

function noteAsked(touched: SessionTouched, at: number, said: string): void {
  for (const env of askedEnvs(said)) touched.asked[env] = at
}

const PASTED_IMAGE_MARK = /\[Image #\d+\]/
const PASTED_IMAGE_SOURCE = /^\[Image: source: (\/[^\]\n]+)\]$/
type Pasted = { promptId?: string; at: number; turn?: AgentTranscriptTurn }

// Claude swaps a pasted or typed image path for "[Image #N]" and keeps the path only in a later meta record.
function attachPastedImage(turns: AgentTranscriptTurn[], pasted: Pasted | undefined, body: string, promptId: string | undefined): void {
  const path = PASTED_IMAGE_SOURCE.exec(body.trim())?.[1]
  if (!path || !pasted || pasted.promptId !== promptId) return
  if (!pasted.turn) {
    pasted.turn = { role: 'you', at: pasted.at, text: '' }
    const after = turns.findIndex((t) => t.at > pasted.at)
    turns.splice(after < 0 ? turns.length : after, 0, pasted.turn)
  }
  pasted.turn.files = [...new Set([...(pasted.turn.files ?? []), path])]
}

function parseClaude(blob: string, turns: AgentTranscriptTurn[], seen: Seen): void {
  let pasted: Pasted | undefined
  for (const record of lines(blob)) {
    const r = record as {
      type?: string
      subtype?: string
      content?: unknown
      isMeta?: boolean
      isCompactSummary?: boolean
      timestamp?: string
      promptId?: string
      message?: { role?: string; content?: unknown; id?: string; usage?: ClaudeUsage }
    }
    if (r.type === 'system' && r.subtype === 'away_summary') attachRecap(turns, r.content)
    if (r.type === 'assistant') noteClaudeUsage(seen, r.message?.id, r.message?.usage)
    if (r.type !== 'user' && r.type !== 'assistant') continue
    if (r.type === 'user' && r.isMeta) {
      attachPastedImage(turns, pasted, textOf(r.message?.content), r.promptId)
      continue
    }
    if (r.isMeta || r.isCompactSummary) continue
    const at = stamp(r.timestamp)
    if (r.type === 'assistant' && Array.isArray(r.message?.content)) {
      for (const block of r.message.content as { type?: string; name?: string; input?: unknown }[]) {
        if (block?.type === 'tool_use' && block.name) countTool(seen, at, block.name, block.input)
      }
    }
    const body = textOf(r.message?.content)
    if (body && !isInjected(body)) {
      if (r.type === 'user') noteAsked(seen.touched, at, body)
      const before = turns.length
      pushSaid(turns, r.type === 'user' ? 'you' : 'agent', at, body)
      if (r.type === 'user' && PASTED_IMAGE_MARK.test(body)) pasted = { promptId: r.promptId, at, turn: turns.length > before ? turns[turns.length - 1] : undefined }
      continue
    }
    const tool = r.type === 'assistant' ? toolOf(r.message?.content) : ''
    if (tool) push(turns, { role: 'tool', at, text: tool })
  }
}

const CODEX_GENERATED_IMAGE = /Generated images are saved to .+?\bas (\/\S+?\.(?:png|jpe?g|gif|webp))\b/gi

function parseCodex(blob: string, turns: AgentTranscriptTurn[], seen: Seen): void {
  for (const record of lines(blob)) {
    const r = record as {
      type?: string
      timestamp?: string
      payload?: {
        type?: string
        role?: string
        content?: unknown
        name?: string
        namespace?: string
        arguments?: unknown
        input?: unknown
        action?: unknown
        output?: unknown
      }
    }
    if (r.type === 'event_msg' && r.payload?.type === 'token_count') noteCodexUsage(seen, r.payload as CodexTokens)
    if (r.type !== 'response_item') continue
    const p = r.payload
    const at = stamp(r.timestamp)
    if (p?.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const body = textOf(p.content)
      if (body && !isInjected(body)) {
        if (p.role === 'user') noteAsked(seen.touched, at, body)
        pushSaid(turns, p.role === 'user' ? 'you' : 'agent', at, body)
      }
      continue
    }
    if (p?.type === 'custom_tool_call_output' || p?.type === 'function_call_output') {
      const out = textOf(p.output)
      if (out.includes('Generated images are saved to')) {
        const files = [...new Set([...out.matchAll(CODEX_GENERATED_IMAGE)].map((m) => m[1]))].filter((f) => existsSync(f))
        if (files.length > 0) push(turns, { role: 'tool', at, text: 'Generated image', files })
      }
      continue
    }
    if (p?.type === 'custom_tool_call' && p.name) countTool(seen, at, p.name, p.input)
    if (p?.type === 'function_call' || p?.type === 'local_shell_call') {
      const name = p.name || (p.type === 'local_shell_call' ? 'shell' : '')
      if (!name) continue
      countTool(seen, at, name, p.arguments ?? p.action, p.namespace)
      const detail = toolDetail(name, p.arguments ?? p.action)
      const shown = stepName(name, p.arguments ?? p.action)
      push(turns, { role: 'tool', at, text: detail ? `${shown} \u00b7 ${detail}` : shown })
    }
  }
}

interface Cursor {
  path: string
  parse: Parse
  offset: number
  turns: AgentTranscriptTurn[]
  seen: Seen
  opening?: AgentTranscriptTurn
  untalliedEnd: number
  tallying?: Promise<void>
}

const cursors = new Map<string, Cursor>()
const TOOL_LINE = /"(tool_use|function_call|custom_tool_call|local_shell_call|output_tokens|token_count)"/

function yieldLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function mergeSeen(earlier: Seen, later: Seen, additiveOutput: boolean): void {
  for (const [key, laterUse] of later.tally) {
    const cur = earlier.tally.get(key)
    if (!cur) {
      earlier.tally.set(key, laterUse)
      continue
    }
    cur.calls += laterUse.calls
    if (laterUse.lastAt >= cur.lastAt) {
      cur.lastAt = laterUse.lastAt
      cur.lastDetail = laterUse.lastDetail
    }
    for (const [tool, count] of Object.entries(laterUse.tools)) {
      cur.tools[tool] = (cur.tools[tool] ?? 0) + count
    }
  }
  for (const [path, at] of Object.entries(later.touched.edits)) keepLatest(earlier.touched.edits, path, at, EDITS_KEPT)
  for (const [path, at] of Object.entries(later.touched.reads)) keepLatest(earlier.touched.reads, path, at, READS_KEPT)
  for (const deploy of later.touched.deploys) {
    const again = earlier.touched.deploys.findIndex((d) => d.command === deploy.command)
    if (again >= 0) earlier.touched.deploys.splice(again, 1)
    earlier.touched.deploys.push(deploy)
  }
  if (earlier.touched.deploys.length > DEPLOYS_KEPT) {
    earlier.touched.deploys.splice(0, earlier.touched.deploys.length - DEPLOYS_KEPT)
  }
  for (const [env, at] of Object.entries(later.touched.asked)) earlier.touched.asked[env] = at
  for (const id of later.counted) earlier.counted.add(id)
  if (additiveOutput) {
    earlier.usage.output += later.usage.output
  } else if (later.usage.output > 0) {
    earlier.usage.output = later.usage.output
  }
  if (later.usage.context !== undefined) earlier.usage.context = later.usage.context
  if (later.usage.contextWindow !== undefined) earlier.usage.contextWindow = later.usage.contextWindow
  if (later.usage.planUsedPct !== undefined) earlier.usage.planUsedPct = later.usage.planUsedPct
}

async function ensureTallied(cursor: Cursor): Promise<void> {
  if (cursor.untalliedEnd <= 0) return
  if (cursor.tallying) return cursor.tallying
  cursor.tallying = (async () => {
    const to = cursor.untalliedEnd
    const headSeen = newSeen()
    for (const id of cursor.seen.counted) headSeen.counted.add(id)
    let fh: FileHandle | undefined
    try {
      fh = await open(cursor.path, 'r')
      let from = 0
      let step = CONFIG.AGENT_RELAY.TRANSCRIPT_TALLY_CHUNK_BYTES
      while (from < to) {
        const live = cursors.get(cursor.path)
        if (live && live !== cursor) return
        const len = Math.min(to - from, step)
        const buf = Buffer.alloc(len)
        const { bytesRead } = await fh.read(buf, 0, len, from)
        if (bytesRead <= 0) break
        const chunk = completeLines(bytesRead === len ? buf : buf.subarray(0, bytesRead))
        if (!chunk.used) {
          if (from + bytesRead >= to) break
          step *= 2
          await yieldLoop()
          continue
        }
        step = CONFIG.AGENT_RELAY.TRANSCRIPT_TALLY_CHUNK_BYTES
        const hits = chunk.text.split('\n').filter((line) => TOOL_LINE.test(line))
        cursor.parse(hits.join('\n'), [], headSeen)
        from += chunk.used
        if (from < to) await yieldLoop()
      }
      const live = cursors.get(cursor.path)
      if (live && live !== cursor) return
      mergeSeen(headSeen, cursor.seen, cursor.parse === parseClaude)
      cursor.seen = headSeen
      cursor.untalliedEnd = 0
    } catch {
      return
    } finally {
      await fh?.close().catch(() => undefined)
      cursor.tallying = undefined
    }
  })()
  return cursor.tallying
}

// Append-only JSONL: after the first read only the new bytes are parsed.
function readCursor(path: string, parse: Parse): Cursor | undefined {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    return undefined
  }
  let cursor = cursors.get(path)
  try {
    let midLine = false
    if (!cursor || size < cursor.offset) {
      cursor = { path, parse, offset: 0, turns: [], seen: newSeen(), untalliedEnd: 0 }
      if (size > FIRST_READ_BYTES) {
        const head: AgentTranscriptTurn[] = []
        parse(completeLines(readRange(path, 0, HEAD_BYTES)).text, head, newSeen())
        cursor.opening = head.find((t) => t.role === 'you')
        cursor.offset = size - FIRST_READ_BYTES
        midLine = true
      }
    }
    let buf = readRange(path, cursor.offset, size)
    if (midLine) {
      const skip = buf.indexOf(0x0a) + 1
      buf = buf.subarray(skip)
      cursor.offset += skip
      cursor.untalliedEnd = cursor.offset
    }
    const chunk = completeLines(buf)
    parse(chunk.text, cursor.turns, cursor.seen)
    cursor.offset += chunk.used
  } catch {
    return cursor
  }
  cursor.opening ??= cursor.turns.find((t) => t.role === 'you')
  if (cursor.turns.length > KEPT_TURNS) cursor.turns = cursor.turns.slice(-KEPT_TURNS)
  cursors.delete(path)
  cursors.set(path, cursor)
  if (cursors.size > CURSORS_MAX) cursors.delete(cursors.keys().next().value as string)
  return cursor
}

function withOpening(recent: AgentTranscriptTurn[], opening?: AgentTranscriptTurn): AgentTranscriptTurn[] {
  if (!opening || recent.includes(opening)) return recent
  return [opening, ...recent]
}

export type TranscriptSession = { cwd?: string; sessionId?: string; since?: number; facts?: { agent?: string; agentPid?: number } }

function* candidateSources(session: TranscriptSession, home: string): Generator<{ path: string; parse: Parse }> {
  const id = session.sessionId
  if (!id) return
  const codexFirst = (session.facts?.agent ?? '').toLowerCase().includes('codex')
  const claude = (): { path: string; parse: Parse }[] =>
    (session.cwd ? claudeTranscriptPaths(home, session.cwd, id) : []).map((path) => ({ path, parse: parseClaude }))
  const codex = (): { path: string; parse: Parse }[] => {
    const path = codexTranscriptPath(home, id)
    return path ? [{ path, parse: parseCodex }] : []
  }
  for (const group of codexFirst ? [codex, claude] : [claude, codex]) {
    for (const source of group()) yield source
  }
}

function sessionCursor(session: TranscriptSession, home: string): Cursor | undefined {
  return sessionSource(session, home)?.cursor
}

export function sessionAccountHome(session: TranscriptSession, home = homedir()): { backend: 'claude' | 'codex'; dir: string } | null {
  const path = sessionSource(session, home)?.path
  if (!path) return null
  if (path.startsWith(join(home, '.codex') + '/')) return { backend: 'codex', dir: join(home, '.codex') }
  return { backend: 'claude', dir: dirname(dirname(dirname(path))) }
}

function sessionSource(session: TranscriptSession, home: string): { cursor: Cursor; path: string } | undefined {
  for (const source of candidateSources(session, home)) {
    const cursor = readCursor(source.path, source.parse)
    if (cursor?.turns.length) return { cursor, path: source.path }
  }
  return undefined
}

export const EMPTY_TRANSCRIPT_HEADER: AgentTranscriptHeader = { hasTurns: false, turns: [] }

function headerFromTurns(turns: AgentTranscriptTurn[], opening?: AgentTranscriptTurn): AgentTranscriptHeader {
  const first = opening ?? turns.find((t) => t.role === 'you')
  return {
    hasTurns: turns.length > 0 || Boolean(first),
    firstUserMessage: first?.text,
    turns: withOpening(turns.slice(-CONFIG.AGENT_RELAY.TRANSCRIPT_HEADER_TURNS), first)
  }
}

export function readSessionTranscriptHeader(session: TranscriptSession, home = homedir()): AgentTranscriptHeader {
  const headerBytes = CONFIG.AGENT_RELAY.TRANSCRIPT_HEADER_BYTES
  for (const source of candidateSources(session, home)) {
    let size: number
    try {
      size = statSync(source.path).size
    } catch {
      continue
    }
    if (size === 0) continue
    const cached = cursors.get(source.path)
    if (cached && cached.offset === size && cached.turns.length > 0) {
      return headerFromTurns(cached.turns, cached.opening)
    }
    try {
      const head: AgentTranscriptTurn[] = []
      source.parse(completeLines(readRange(source.path, 0, Math.min(size, headerBytes))).text, head, newSeen())
      const opening = head.find((t) => t.role === 'you')
      let recent = head
      if (size > headerBytes) {
        let tailBuf = readRange(source.path, size - headerBytes, size)
        const skip = tailBuf.indexOf(0x0a) + 1
        tailBuf = tailBuf.subarray(skip)
        const tail: AgentTranscriptTurn[] = []
        source.parse(completeLines(tailBuf).text, tail, newSeen())
        if (tail.length > 0) recent = tail
      }
      if (recent.length > 0 || opening) return headerFromTurns(recent, opening)
    } catch {
      continue
    }
  }
  const other = readOpencodeTranscript(session, home) ?? readAntigravityTranscript(session, home) ?? readCursorTranscript(session, home) ?? readGrokTranscript(session, home) ?? []
  return other.length > 0 ? headerFromTurns(other) : EMPTY_TRANSCRIPT_HEADER
}

export function sessionTranscriptStamp(session: TranscriptSession, home = homedir()): string | null {
  for (const source of candidateSources(session, home)) {
    const stat = statSync(source.path, { throwIfNoEntry: false })
    if (stat && stat.size > 0) return `${stat.mtimeMs}:${stat.size}`
  }
  return null
}

// Empty = no transcript found, i.e. a session that has not written one yet.
export function readSessionTranscript(session: TranscriptSession, home = homedir()): AgentTranscriptTurn[] {
  const cursor = sessionCursor(session, home)
  if (cursor) return withOpening(cursor.turns.slice(-MAX_TURNS), cursor.opening)
  const other = readOpencodeTranscript(session, home) ?? readAntigravityTranscript(session, home) ?? readCursorTranscript(session, home) ?? readGrokTranscript(session, home) ?? []
  return other.length > MAX_TURNS ? [other[0], ...other.slice(-MAX_TURNS)] : other
}

export async function readSessionTools(session: TranscriptSession, home = homedir()): Promise<AgentToolUse[]> {
  const cursor = sessionCursor(session, home)
  if (!cursor) return []
  await ensureTallied(cursor)
  return [...cursor.seen.tally.values()].sort((a, b) => b.calls - a.calls)
}

export async function readSessionUsage(session: TranscriptSession, home = homedir()): Promise<AgentSessionUsage | null> {
  const cursor = sessionCursor(session, home)
  if (!cursor) return readGrokUsage(session, home)
  await ensureTallied(cursor)
  const usage = cursor.seen.usage
  return usage.output > 0 || usage.context ? usage : null
}

export async function readSessionTouched(session: TranscriptSession, home = homedir()): Promise<SessionTouched> {
  const cursor = sessionCursor(session, home)
  if (!cursor) return { edits: {}, reads: {}, deploys: [], asked: {} }
  await ensureTallied(cursor)
  return cursor.seen.touched
}

const HELPER_TAIL_BYTES = 256 * 1024
// A killed helper never writes `end_turn`; this drops it once it goes quiet.
const HELPER_STALE_MS = 30 * 60_000

function helperStep(path: string, size: number): { done: boolean; doing: string } {
  const records = lines(completeLines(readRange(path, Math.max(0, size - HELPER_TAIL_BYTES), size)).text)
  const replies = records.filter((r) => (r as { type?: string }).type === 'assistant') as {
    message?: { stop_reason?: string; content?: unknown }
  }[]
  if (replies.at(-1)?.message?.stop_reason === 'end_turn') return { done: true, doing: '' }
  const doing = replies.findLast((r) => toolOf(r.message?.content))
  return { done: false, doing: doing ? toolOf(doing.message?.content) : '' }
}

// Claude Code's own background agents, read off `<session>/subagents/*.meta.json`.
export function readRunningHelpers(
  session: { cwd?: string; sessionId?: string },
  home = homedir(),
  now = Date.now()
): AgentHelper[] {
  if (!session.cwd || !session.sessionId) return []
  const helpers: AgentHelper[] = []
  for (const transcript of claudeTranscriptPaths(home, session.cwd, session.sessionId)) {
    const dir = join(transcript.replace(/\.jsonl$/, ''), 'subagents')
    let names: string[]
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.meta.json'))
    } catch {
      continue
    }
    for (const name of names) {
      const log = join(dir, name.replace(/\.meta\.json$/, '.jsonl'))
      try {
        const stat = statSync(log)
        if (now - stat.mtimeMs > HELPER_STALE_MS) continue
        const step = helperStep(log, stat.size)
        if (step.done) continue
        const meta = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { description?: string }
        helpers.push({ task: meta.description?.trim() || 'Background agent', doing: step.doing, since: stat.birthtimeMs })
      } catch {
        continue
      }
    }
  }
  return helpers.sort((a, b) => a.since - b.since)
}
