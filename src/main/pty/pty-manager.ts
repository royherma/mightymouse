import { spawn as ptySpawn, type IPty } from 'node-pty'
import { devLog } from '../../shared/env'
import type { KittyImage } from '../agent-relay/kitty-images'
import type { PaneKey, PaneScreen, PaneScreenFind } from '../agent-relay/picker-keys'
import type { HibernateOptions } from '../voice-routing/session-hibernate'
import { encodePaneKeys } from './pty-keys'
import { VtScreen } from './vt-screen'

const DEFAULT_COLS = 120
const DEFAULT_ROWS = 36
const EARLY_EXIT_MS = 5000
const DEFAULT_WARM_POOL_SIZE = 8
const DEFAULT_MIN_IDLE_MS = 2 * 60 * 60_000
const DEFAULT_MAX_IDLE_MS = 24 * 60 * 60_000
const EXITED_KEEP_MS = 10 * 60_000
const STRIP_ENV_PREFIXES = ['CMUX_', 'CLAUDE_CODE_', 'CODEX_']
const KEEP_ENV_EXACT = new Set(['CLAUDE_CODE_OAUTH_TOKEN'])
const STRIP_ENV_EXACT = new Set([
  'TMUX',
  'TMUX_PANE',
  'CLAUDECODE',
  'ANTIGRAVITY_AGENT',
  '__CFBundleIdentifier',
  'ELECTRON_RUN_AS_NODE'
])

interface PtyEntry {
  id: string
  name: string
  cwd: string
  pty: IPty
  screen: VtScreen
  createdAt: number
  lastActivityAt: number
  lastInputAt: number
  lastBusyAt: number
  keep: boolean
  alive: boolean
  exitedAt?: number
  watchers: Set<() => void>
  cleanupTimer?: ReturnType<typeof setTimeout>
}

const entries = new Map<string, PtyEntry>()
const exitListeners = new Set<(ptyId: string) => void>()
let seq = 0

export function cleanEnv(
  extra?: Record<string, string>,
  ptyId?: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue
    if (!KEEP_ENV_EXACT.has(k)) {
      if (STRIP_ENV_EXACT.has(k)) continue
      if (STRIP_ENV_PREFIXES.some((p) => k.startsWith(p))) continue
    }
    env[k] = v
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'mightymouse'
  if (ptyId) env.MM_PTY_ID = ptyId
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (platform === 'win32') {
        const lower = k.toLowerCase()
        for (const existing of Object.keys(env)) {
          if (existing !== k && existing.toLowerCase() === lower) delete env[existing]
        }
      }
      env[k] = v
    }
  }
  return env
}

function defaultShell(): string {
  if (process.platform === 'win32') return process.env.COMSPEC || 'powershell.exe'
  return process.env.SHELL || '/bin/zsh'
}

export interface SpawnPtyInput {
  name: string
  cwd: string
  file?: string
  args?: string[]
  env?: Record<string, string>
  cols?: number
  rows?: number
  keep?: boolean
}

export interface SpawnPtyResult {
  ok: true
  ptyId: string
  pid: number
}

export function spawnPty(input: SpawnPtyInput): SpawnPtyResult | { ok: false; error: string } {
  const id = `pty-${Date.now().toString(36)}-${++seq}`
  const cols = input.cols ?? DEFAULT_COLS
  const rows = input.rows ?? DEFAULT_ROWS
  const file = input.file && input.file !== '' ? input.file : defaultShell()
  const args = input.file && input.file !== '' ? (input.args ?? []) : process.platform === 'win32' ? [] : ['-l']
  const screen = new VtScreen(cols, rows)

  let proc: IPty
  try {
    proc = ptySpawn(file, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: input.cwd,
      env: cleanEnv(input.env, id)
    })
  } catch (err) {
    screen.dispose()
    return { ok: false, error: (err as Error).message }
  }

  const now = Date.now()
  const entry: PtyEntry = {
    id,
    name: input.name,
    cwd: input.cwd,
    pty: proc,
    screen,
    createdAt: now,
    lastActivityAt: now,
    lastInputAt: now,
    lastBusyAt: now,
    keep: input.keep === true,
    alive: true,
    watchers: new Set()
  }
  entries.set(id, entry)

  const notify = (): void => {
    entry.watchers.forEach((fn) => fn())
  }

  proc.onData((chunk) => {
    entry.lastActivityAt = Date.now()
    entry.screen.write(chunk, notify)
  })

  proc.onExit(({ exitCode }) => {
    entry.alive = false
    entry.exitedAt = Date.now()
    const elapsed = entry.exitedAt - entry.createdAt
    if (exitCode !== 0 || elapsed < EARLY_EXIT_MS) {
      entry.screen.write(`\r\n${entry.name} stopped (exit code ${exitCode}). Its last output is above.\r\n`, notify)
    } else {
      notify()
    }
    exitListeners.forEach((fn) => fn(id))
    entry.cleanupTimer = setTimeout(() => {
      const cur = entries.get(id)
      if (cur === entry && !cur.alive) {
        entries.delete(id)
        cur.screen.dispose()
      }
    }, EXITED_KEEP_MS)
  })

  return { ok: true, ptyId: id, pid: proc.pid }
}

export function hasPty(id: string | undefined): boolean {
  return Boolean(id && entries.has(id))
}

export function isPtyAlive(id: string | undefined): boolean {
  return Boolean(id && entries.get(id)?.alive)
}

export function ptyPid(id: string | undefined): number | undefined {
  const entry = id ? entries.get(id) : undefined
  return entry?.alive ? entry.pty.pid : undefined
}

export function listAlivePtyIds(): Set<string> {
  const out = new Set<string>()
  for (const [id, entry] of entries) {
    if (entry.alive) out.add(id)
  }
  return out
}

export function listKnownPtyIds(): Set<string> {
  return new Set(entries.keys())
}

export function onPtyExit(fn: (ptyId: string) => void): () => void {
  exitListeners.add(fn)
  return () => {
    exitListeners.delete(fn)
  }
}

export function capturePtyScreen(id: string, back = 0): PaneScreen | null {
  const entry = entries.get(id)
  return entry ? entry.screen.captureScreen(back) : null
}

export function capturePtyTail(id: string, maxLines: number): string | null {
  const entry = entries.get(id)
  return entry ? entry.screen.captureTail(maxLines) : null
}

export function findInPty(id: string, query: string): PaneScreenFind | null {
  const entry = entries.get(id)
  return entry ? entry.screen.find(query) : null
}

export function writePtyKeys(id: string, keys: PaneKey[]): boolean {
  const entry = entries.get(id)
  if (!entry?.alive) return false
  const seq = encodePaneKeys(keys, entry.screen.modes())
  if (seq === null) return false
  const now = Date.now()
  entry.lastActivityAt = now
  entry.lastInputAt = now
  entry.pty.write(seq)
  return true
}

export function writePtyText(id: string, text: string, submit = true): boolean {
  const entry = entries.get(id)
  if (!entry?.alive) return false
  const modes = entry.screen.modes()
  const clean = text.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '')
  const payload = modes.bracketedPaste
    ? `\x1b[200~${clean}\x1b[201~`
    : submit
      ? clean
      : clean.replace(/[\r\n]+/g, ' ')
  const now = Date.now()
  entry.lastActivityAt = now
  entry.lastInputAt = now
  entry.pty.write(payload)
  if (submit) {
    // Brief delay lets interactive CLIs finish reading the pasted chunk before Enter.
    setTimeout(() => {
      if (entry.alive) entry.pty.write('\r')
    }, 35)
  }
  return true
}

export function resizePty(id: string, cols: number, rows: number): boolean {
  const entry = entries.get(id)
  if (!entry) return false
  const c = Math.max(20, Math.min(400, Math.floor(cols)))
  const r = Math.max(4, Math.min(200, Math.floor(rows)))
  if (c === entry.screen.cols && r === entry.screen.rows) return true
  entry.screen.resize(c, r)
  if (entry.alive) {
    try {
      entry.pty.resize(c, r)
    } catch {
      return false
    }
  }
  entry.watchers.forEach((fn) => fn())
  return true
}

export function watchPty(id: string, onChange: () => void): () => void {
  const entry = entries.get(id)
  if (!entry) return () => {}
  entry.watchers.add(onChange)
  return () => {
    entry.watchers.delete(onChange)
  }
}

export function ptyImage(id: string | undefined, imageId: number): KittyImage | undefined {
  return id ? entries.get(id)?.screen.image(imageId) : undefined
}

export function ptyImageVersions(id: string | undefined): Record<number, number> | undefined {
  return id ? entries.get(id)?.screen.imageVersions() : undefined
}

export function killPty(id: string): boolean {
  const entry = entries.get(id)
  if (!entry) return false
  clearTimeout(entry.cleanupTimer)
  entries.delete(id)
  if (entry.alive) {
    try {
      entry.pty.kill()
    } catch (err) {
      devLog.warn('[pty] kill failed', (err as Error).message)
    }
  }
  entry.screen.dispose()
  return true
}

export function hibernateIdlePtys(
  workingIds: ReadonlySet<string>,
  opts: HibernateOptions = {},
  relayIdleAt?: Record<string, number>
): string[] {
  const warmPoolSize = opts.warmPoolSize ?? DEFAULT_WARM_POOL_SIZE
  const minIdleMs = opts.minIdleMs ?? DEFAULT_MIN_IDLE_MS
  const maxIdleMs = opts.maxIdleMs ?? DEFAULT_MAX_IDLE_MS
  const now = Date.now()

  for (const e of entries.values()) {
    if (workingIds.has(e.id)) e.lastBusyAt = now
  }

  const idleRef = (e: PtyEntry): number =>
    Math.max(e.createdAt, e.lastInputAt, e.lastBusyAt, relayIdleAt?.[e.id] ?? 0)

  const eligible = [...entries.values()]
    .filter((e) => {
      if (!e.alive || e.keep) return false
      if (workingIds.has(e.id)) return false
      if (now - e.createdAt < minIdleMs) return false
      const idleFor = now - idleRef(e)
      if (idleFor < minIdleMs) return false
      if (e.watchers.size > 0 && idleFor < maxIdleMs) return false
      return true
    })
    .sort((a, b) => idleRef(b) - idleRef(a))

  const killed: string[] = []
  for (let i = 0; i < eligible.length; i++) {
    const e = eligible[i]
    if (i >= warmPoolSize || now - idleRef(e) >= maxIdleMs) {
      if (killPty(e.id)) killed.push(e.id)
    }
  }
  if (killed.length > 0) {
    devLog.log('[routing] hibernated idle PTY sessions', { count: killed.length, ptys: killed })
  }
  return killed
}

export function disposeAllPtys(): void {
  for (const id of [...entries.keys()]) killPty(id)
}
