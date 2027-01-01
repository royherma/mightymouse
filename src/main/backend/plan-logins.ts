import { spawn, type ChildProcess, type SpawnOptions } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { homedir, tmpdir } from 'os'
import { join, sep } from 'path'
import { CONFIG } from '../../shared/config'
import { PATHS } from '../store/paths'
import { clearBinaryCache, resolveBinary, shell } from '../platform'
import { BACKENDS } from './adapters'
import { SERVER_KEY as MCP_SERVER_KEY } from '../agent-relay/mcp-clients'
import {
  PLAN_BACKENDS,
  PLAN_LOGINS,
  isPlanLoginOpen,
  nextPlanLogin,
  type AntigravityPlan,
  type GrokPlan,
  type PlanBackend,
  type PlanLogin,
  type PlanLoginPicks,
  type PlanLoginsResult,
  type PlanWindow,
  type PlanWindowName
} from '../../shared/plan-logins'

const STORE_FILE = join(PATHS.ROOT, 'plan-logins.json')
const LOGINS_DIR = join(PATHS.ROOT, 'plan-logins')
const PICKS_FILE = join(PATHS.ROOT, 'plan-login-picks.json')
const HOME_ENV: Record<PlanBackend, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }
const DEFAULT_HOME: Record<PlanBackend, string> = {
  claude: join(homedir(), '.claude'),
  codex: join(homedir(), '.codex')
}
const SHARED_CONFIG: Record<PlanBackend, string[]> = {
  claude: ['CLAUDE.md', 'settings.json', 'skills', 'agents', 'commands', 'hooks', 'plugins', 'rules'],
  codex: ['config.toml', 'AGENTS.md', 'instructions.md', 'hooks.json', 'skills', 'prompts']
}
const SIGN_IN_ARGS: Record<PlanBackend, string[]> = { claude: ['auth', 'login'], codex: ['login'] }
const CLAUDE_PROBE_ARGS = ['-p', 'Reply with ok', '--model', 'haiku', '--tools', '', '--output-format', 'stream-json', '--verbose']
const LIMIT_TEXT = /usage limit|hit your (?:usage )?limit|limit reached/i
const PLAN_UNAVAILABLE_TEXT =
  /oauth_not_allowed_for_organization|oauth_org_not_allowed|can't use your claude subscription|plan has ended|payment is past due|billing_error|authentication_error|not logged in|please run \/login/i
const FIVE_HOUR_MINS = 300

interface Account {
  email: string
  plan: string
  windows?: PlanWindow[]
  limitedUntil?: number | null
}

// Inherited from a launching agent's shell, it turns the default login into that account; setting it to ~/.claude signs out instead.
delete process.env.CLAUDE_CONFIG_DIR

let cache: PlanLogin[] | null = null
let signingIn: ChildProcess | null = null

export const isPlanBackend = (b: string): b is PlanBackend => (PLAN_BACKENDS as readonly string[]).includes(b)

const blankLogin = (backend: PlanBackend, id: string, dir: string | null): PlanLogin => ({
  id, backend, email: '', plan: '', dir, windows: [], checkedAt: null, limitedUntil: null
})

function load(): PlanLogin[] {
  if (cache) return cache
  let saved: PlanLogin[] = []
  try {
    saved = JSON.parse(readFileSync(STORE_FILE, 'utf-8')) as PlanLogin[]
  } catch { /* no file yet: only the default logins exist */ }
  const defaults = PLAN_BACKENDS.filter((b) => !saved.some((l) => l.backend === b && l.dir === null)).map(
    (b) => blankLogin(b, `${b}-default`, null)
  )
  cache = [...defaults, ...saved]
  return cache
}

function save(next: PlanLogin[]): void {
  cache = next
  writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), 'utf-8')
}

function patch(id: string, fields: Partial<PlanLogin>): void {
  save(load().map((l) => (l.id === id ? { ...l, ...fields } : l)))
}

const envFor = (l: PlanLogin): Record<string, string> => (l.dir ? { [HOME_ENV[l.backend]]: l.dir } : {})

function spawnCli(bin: string, args: string[], opts: SpawnOptions): ChildProcess {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return spawn(bin, args, opts)
  return spawn(`"${bin}"`, args.map((a) => `"${a}"`), { ...opts, shell: true, windowsHide: true })
}

function runCli(l: PlanLogin, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const bin = BACKENDS[l.backend].binPath ?? ''
    if (bin === '') return resolve({ code: -1, out: '' })
    const child = spawnCli(bin, args, { env: { ...shell.env(), ...envFor(l) }, cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (out += d.toString()))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', () => resolve({ code: -1, out }))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out })
    })
  })
}

function windowName(mins: number): PlanWindowName {
  return mins <= FIVE_HOUR_MINS ? 'five_hour' : 'week'
}

export function parseClaudeLimits(stdout: string): { windows: PlanWindow[]; rejectedUntil: number | null } | null {
  const line = stdout.split('\n').reverse().find((l) => l.includes('"rate_limit_event"'))
  if (!line) return null
  try {
    const info = JSON.parse(line).rate_limit_info
    const w = info.unifiedWindows ?? {}
    const pairs: [PlanWindowName, { utilization: number; resetsAt: number } | undefined][] = [
      ['five_hour', w.five_hour],
      ['week', w.seven_day]
    ]
    const windows = pairs.flatMap(([name, v]) =>
      v ? [{ name, usedPct: Math.round(v.utilization * 100), resetsAt: v.resetsAt * 1000 }] : []
    )
    return { windows, rejectedUntil: info.status === 'rejected' && info.resetsAt ? info.resetsAt * 1000 : null }
  } catch {
    return null
  }
}

type CodexLimit = { usedPercent: number; windowDurationMins: number; resetsAt: number } | null

function codexAccount(l: PlanLogin): Promise<Account | null> {
  return new Promise((resolve) => {
    const bin = BACKENDS.codex.binPath ?? ''
    if (bin === '') return resolve(null)
    const child = spawnCli(bin, ['app-server'], { env: { ...shell.env(), ...envFor(l) }, stdio: ['pipe', 'pipe', 'ignore'] })
    const results: Record<number, Record<string, unknown>> = {}
    let buf = ''
    let settled = false
    const finish = (v: Account | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      resolve(v)
    }
    const timer = setTimeout(() => finish(null), PLAN_LOGINS.CHECK_TIMEOUT_MS)
    child.on('error', () => finish(null))
    child.on('close', () => finish(null))
    child.stdout?.on('data', (d: Buffer) => {
      buf += d.toString()
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        try {
          const msg = JSON.parse(line)
          if (typeof msg.id === 'number') results[msg.id] = msg.result ?? {}
        } catch { /* notifications and non-JSON lines are not ours */ }
      }
      if (!results[2] || !results[3]) return
      const account = results[3].account as { email?: string; planType?: string } | null
      if (!account?.email) return finish(null)
      const limits = results[2].rateLimits as
        | { primary: CodexLimit; secondary: CodexLimit; rateLimitReachedType: string | null }
        | undefined
      const windows = [limits?.primary, limits?.secondary].flatMap((w) =>
        w ? [{ name: windowName(w.windowDurationMins), usedPct: w.usedPercent, resetsAt: w.resetsAt * 1000 }] : []
      )
      const full = windows.filter((w) => w.usedPct >= PLAN_LOGINS.FULL_PCT).map((w) => w.resetsAt)
      const reached = Boolean(limits?.rateLimitReachedType) || full.length > 0
      const limitedUntil = !reached ? null : full.length > 0 ? Math.max(...full) : Date.now() + PLAN_LOGINS.LIMIT_FALLBACK_MS
      finish({ email: account.email, plan: account.planType ?? '', windows, limitedUntil })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.write(
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'mightymouse', version: '1' } } },
        { jsonrpc: '2.0', method: 'initialized' },
        { jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read' },
        { jsonrpc: '2.0', id: 3, method: 'account/read', params: {} }
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n'
    )
  })
}

async function readAccount(l: PlanLogin): Promise<Account | null> {
  if (l.backend === 'codex') return codexAccount(l)
  const { out } = await runCli(l, BACKENDS.claude.authArgs ?? [], PLAN_LOGINS.CHECK_TIMEOUT_MS)
  try {
    const j = JSON.parse(out) as { loggedIn?: boolean; email?: string; subscriptionType?: string }
    return j.loggedIn && j.email ? { email: j.email, plan: j.subscriptionType ?? '' } : null
  } catch {
    return null
  }
}

async function refreshLogin(l: PlanLogin, withUsageProbe: boolean): Promise<void> {
  const account = await readAccount(l)
  if (!account) return
  const fields: Partial<PlanLogin> = { email: account.email, plan: account.plan }
  if (account.windows) Object.assign(fields, { windows: account.windows, checkedAt: Date.now(), limitedUntil: account.limitedUntil ?? null })
  if (l.backend === 'claude' && withUsageProbe) {
    const probe = parseClaudeLimits((await runCli(l, CLAUDE_PROBE_ARGS, PLAN_LOGINS.CHECK_TIMEOUT_MS)).out)
    if (probe) Object.assign(fields, { windows: probe.windows, checkedAt: Date.now(), limitedUntil: probe.rejectedUntil })
  }
  patch(l.id, fields)
}

export function cachedPlanLogins(): PlanLogin[] {
  return load()
}

export async function listPlanLogins(): Promise<PlanLogin[]> {
  await Promise.all(load().map((l) => refreshLogin(l, false)))
  return load()
}

export async function checkPlanUsage(): Promise<PlanLogin[]> {
  await Promise.all(load().map((l) => refreshLogin(l, true)))
  return load()
}

function linkSharedConfig(backend: PlanBackend, dir: string): void {
  for (const name of SHARED_CONFIG[backend]) {
    const from = join(DEFAULT_HOME[backend], name)
    if (existsSync(from)) symlinkSync(from, join(dir, name))
  }
}

function removeDir(dir: string): void {
  if (dir.startsWith(LOGINS_DIR + sep)) rmSync(dir, { recursive: true, force: true })
}

function signIn(l: PlanLogin): Promise<void> {
  return new Promise((resolve) => {
    const bin = BACKENDS[l.backend].binPath ?? ''
    if (bin === '') return resolve()
    const child = spawnCli(bin, SIGN_IN_ARGS[l.backend], { env: { ...shell.env(), ...envFor(l) }, stdio: 'ignore' })
    signingIn = child
    const timer = setTimeout(() => child.kill(), PLAN_LOGINS.SIGN_IN_TIMEOUT_MS)
    const done = (): void => {
      clearTimeout(timer)
      signingIn = null
      resolve()
    }
    child.on('error', done)
    child.on('close', done)
  })
}

export async function addPlanLogin(backend: PlanBackend): Promise<PlanLoginsResult> {
  const fail = (error: string): PlanLoginsResult => ({ logins: load(), error })
  if (signingIn) return fail('A sign-in is already open in your browser.')
  await Promise.all(load().filter((l) => l.email === '').map((l) => refreshLogin(l, false)))
  const id = `${backend}-${Date.now().toString(36)}`
  const dir = join(LOGINS_DIR, id)
  mkdirSync(dir, { recursive: true })
  linkSharedConfig(backend, dir)
  const login = blankLogin(backend, id, dir)
  await signIn(login)
  const account = await readAccount(login)
  if (!account) {
    removeDir(dir)
    return fail('Sign-in did not finish. Try again.')
  }
  const existing = load().find((l) => l.backend === backend && l.email === account.email)
  if (existing) {
    await runCli(login, BACKENDS[backend].logoutArgs ?? [], PLAN_LOGINS.CHECK_TIMEOUT_MS)
    removeDir(dir)
    if (existing.paused) {
      patch(existing.id, { paused: false })
      return { logins: load(), error: null }
    }
    return fail(`${account.email} is already added. Sign in with a different account.`)
  }
  save([...load(), { ...login, email: account.email, plan: account.plan }])
  if (backend === 'claude') syncClaudeLogin(dir)
  await refreshLogin(load().find((l) => l.id === id)!, true)
  return { logins: load(), error: null }
}

export function cancelPlanSignIn(): void {
  signingIn?.kill()
}

export async function reconnectPlanLogin(id: string): Promise<PlanLoginsResult> {
  const login = load().find((l) => l.id === id)
  if (!login) return { logins: load(), error: null }
  if (signingIn) return { logins: load(), error: 'A sign-in is already open in your browser.' }
  await signIn(login)
  const account = await readAccount(login)
  if (!account) return { logins: load(), error: 'Sign-in did not finish. Try again.' }
  patch(id, { email: account.email, plan: account.plan, limitedUntil: null, paused: false })
  if (login.backend === 'claude' && login.dir) syncClaudeLogin(login.dir)
  await refreshLogin(load().find((l) => l.id === id)!, true)
  return { logins: load(), error: null }
}

export async function removePlanLogin(id: string): Promise<PlanLogin[]> {
  const login = load().find((l) => l.id === id)
  if (!login) return load()
  if (!login.dir) {
    patch(id, { paused: true })
    return load()
  }
  await runCli(login, BACKENDS[login.backend].logoutArgs ?? [], PLAN_LOGINS.CHECK_TIMEOUT_MS)
  removeDir(login.dir)
  save(load().filter((l) => l.id !== id))
  return load()
}

function readPicks(): Partial<PlanLoginPicks> {
  try {
    return JSON.parse(readFileSync(PICKS_FILE, 'utf-8')) as Partial<PlanLoginPicks>
  } catch {
    return {}
  }
}

export function planLoginPicks(): PlanLoginPicks {
  const saved = readPicks()
  const logins = load()
  const pickFor = (b: PlanBackend): string => {
    const mine = logins.filter((l) => l.backend === b && !l.paused)
    return (mine.find((l) => l.id === saved[b]) ?? mine.find((l) => l.dir === null) ?? mine[0])?.id ?? ''
  }
  return { claude: pickFor('claude'), codex: pickFor('codex') }
}

export function setPlanLoginPick(backend: PlanBackend, id: string): PlanLoginPicks {
  if (load().some((l) => l.backend === backend && l.id === id)) {
    writeFileSync(PICKS_FILE, JSON.stringify({ ...readPicks(), [backend]: id }, null, 2), 'utf-8')
  }
  return planLoginPicks()
}

type ServerMap = Record<string, unknown>
type ClaudeProject = Record<string, unknown> & { mcpServers?: ServerMap; enabledMcpjsonServers?: string[]; disabledMcpjsonServers?: string[] }
type ClaudeJson = Record<string, unknown> & { mcpServers?: ServerMap; projects?: Record<string, ClaudeProject> }

const ANSWERED_KEY = /^(has(?!Available|OpusPlanDefault).+|.+Dismissed|.+Seen|claudeInChromeDefaultEnabled|theme)$/

const readClaudeJson = (file: string): ClaudeJson | null => {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ClaudeJson) : null
  } catch {
    return null
  }
}

const answeredFrom = (main: Record<string, unknown>, mine: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(main).filter(([key, value]) => ANSWERED_KEY.test(key) && typeof value !== 'object' && !(key in mine)))

function withMainServers(mine: ServerMap | undefined, main: ServerMap | undefined): ServerMap | undefined {
  if (!mine && !main) return undefined
  const next: ServerMap = { ...mine }
  for (const [name, server] of Object.entries(main ?? {})) if (!(name in next)) next[name] = server
  if (main?.[MCP_SERVER_KEY] === undefined) delete next[MCP_SERVER_KEY]
  else next[MCP_SERVER_KEY] = main[MCP_SERVER_KEY]
  return next
}

const union = (mine: string[] | undefined, main: string[] | undefined): string[] | undefined =>
  main?.length ? [...new Set([...(mine ?? []), ...main])] : mine

function withMainProject(mine: ClaudeProject = {}, main: ClaudeProject): ClaudeProject {
  const next: ClaudeProject = { ...answeredFrom(main, mine), ...mine }
  if (main.hasTrustDialogAccepted === true) next.hasTrustDialogAccepted = true
  const servers = withMainServers(mine.mcpServers, main.mcpServers)
  if (servers) next.mcpServers = servers
  const enabled = union(mine.enabledMcpjsonServers, main.enabledMcpjsonServers)
  const disabled = union(mine.disabledMcpjsonServers, main.disabledMcpjsonServers)
  if (enabled) next.enabledMcpjsonServers = enabled
  if (disabled) next.disabledMcpjsonServers = disabled
  return next
}

// Only fills what this login lacks (its oauthAccount, userID and caches stay its own); mightymouse-code always mirrors the main login.
export function syncClaudeLogin(dir: string, cwd?: string): void {
  if (!dir.startsWith(LOGINS_DIR + sep)) return
  const file = join(dir, '.claude.json')
  try {
    const mine = existsSync(file) ? readClaudeJson(file) : {}
    if (!mine) return
    const main = readClaudeJson(join(homedir(), '.claude.json'))
    const next: ClaudeJson = { ...(main ? answeredFrom(main, mine) : {}), ...mine, hasCompletedOnboarding: true }
    const servers = main ? withMainServers(mine.mcpServers, main.mcpServers) : undefined
    if (servers) next.mcpServers = servers
    const mainProject = cwd ? main?.projects?.[cwd] : undefined
    if (cwd && mainProject) next.projects = { ...mine.projects, [cwd]: withMainProject(mine.projects?.[cwd], mainProject) }
    const text = JSON.stringify(next, null, 2)
    if (text === JSON.stringify(mine, null, 2)) return
    const tmp = `${file}.mm-${process.pid}.tmp`
    writeFileSync(tmp, text, { encoding: 'utf-8', mode: 0o600 })
    renameSync(tmp, file)
  } catch (err) {
    console.warn('[plan-logins] could not sync Claude login settings', dir, err)
  }
}

export function syncAllClaudeLogins(): void {
  for (const l of load()) if (l.backend === 'claude' && l.dir) syncClaudeLogin(l.dir)
}

function launchEnv(l: PlanLogin, cwd?: string): Record<string, string> {
  if (l.backend === 'claude' && l.dir) syncClaudeLogin(l.dir, cwd)
  return envFor(l)
}

export function pickedLoginEnv(backend: string, cwd?: string): Record<string, string> {
  if (!isPlanBackend(backend)) return {}
  const login = load().find((l) => l.id === planLoginPicks()[backend])
  return login ? launchEnv(login, cwd) : {}
}

export function pickPlanLogin(backend: string, cwd?: string): { id: string; env: Record<string, string> } | null {
  if (!isPlanBackend(backend)) return null
  const mine = load().filter((l) => l.backend === backend && !l.paused)
  const pick = nextPlanLogin(mine, planLoginPicks()[backend], Date.now())
  return pick ? { id: pick.id, env: launchEnv(pick, cwd) } : null
}

export function planLoginHasRoom(backend: string): boolean {
  return load().some((l) => l.backend === backend && !l.paused && isPlanLoginOpen(l, Date.now()))
}

// Returns true when this run failed because the login hit its plan limit.
export function recordPlanRun(id: string, code: number | null, stdout: string, stderr: string): boolean {
  const login = load().find((l) => l.id === id)
  if (!login) return false
  const now = Date.now()
  const claude = login.backend === 'claude' ? parseClaudeLimits(stdout) : null
  const windows = claude?.windows ?? login.windows
  let until = claude?.rejectedUntil ?? null
  const combined = `${stdout}\n${stderr}`
  if (until === null && code !== 0 && LIMIT_TEXT.test(combined)) {
    const full = windows.filter((w) => w.resetsAt > now).map((w) => w.resetsAt)
    until = full.length > 0 ? Math.min(...full) : now + PLAN_LOGINS.LIMIT_FALLBACK_MS
  } else if (until === null && code !== 0 && PLAN_UNAVAILABLE_TEXT.test(combined)) {
    until = now + PLAN_LOGINS.LIMIT_FALLBACK_MS
  }
  patch(id, {
    windows,
    checkedAt: claude ? now : login.checkedAt,
    ...(until !== null ? { limitedUntil: until } : {})
  })
  if (login.backend === 'codex') void refreshLogin(login, false)
  return until !== null
}

const outsideAccounts = new Map<string, Promise<Account | null>>()

export async function planAccountFor(backend: PlanBackend, dir: string): Promise<{ email: string; plan: string } | null> {
  const loginDir = dir === DEFAULT_HOME[backend] ? null : dir
  const known = load().find((l) => l.backend === backend && l.dir === loginDir)
  if (known && known.email === '') await refreshLogin(known, false)
  const saved = known && load().find((l) => l.id === known.id)
  if (saved?.email) return { email: saved.email, plan: saved.plan }
  if (known) return null
  const key = `${backend}:${dir}`
  if (!outsideAccounts.has(key)) outsideAccounts.set(key, readAccount(blankLogin(backend, key, dir)))
  const account = await outsideAccounts.get(key)
  return account ? { email: account.email, plan: account.plan } : null
}

const AGY_USAGE_TIMEOUT_MS = 20_000

interface AgyUsageJson {
  response?: unknown
  command?: {
    data?: {
      groups?: Array<{
        name?: unknown
        buckets?: Array<{
          window?: unknown
          name?: unknown
          remaining_fraction?: unknown
          reset_time?: unknown
        }>
      }>
    }
  }
}

function sortAgyWindows(windows: PlanWindow[]): PlanWindow[] {
  const groups = [...new Set(windows.map((w) => w.label ?? ''))]
  const rank = (w: PlanWindow): number => groups.indexOf(w.label ?? '') * 2 + (w.name === 'five_hour' ? 0 : 1)
  return windows.sort((a, b) => rank(a) - rank(b))
}

function parseAgyUsageText(stdout: string): PlanWindow[] {
  const windows = stdout.split('\n').flatMap((line) => {
    const [group, limit, pct, resets] = line.split('\t').map((s) => s.trim())
    const left = Number.parseFloat(pct ?? '')
    const resetsAt = Date.parse(resets ?? '')
    if (!/ models$/i.test(group ?? '') || Number.isNaN(left) || Number.isNaN(resetsAt)) return []
    const name: PlanWindowName = /five hour/i.test(limit) ? 'five_hour' : 'week'
    return [{ name, usedPct: Math.round(100 - left), resetsAt, label: group.replace(/ models$/i, '') }]
  })
  return sortAgyWindows(windows)
}

export function parseAgyUsage(stdout: string): PlanWindow[] {
  const trimmed = stdout.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as AgyUsageJson
      const groups = parsed.command?.data?.groups
      if (Array.isArray(groups)) {
        const windows = groups.flatMap((g) => {
          const groupName = typeof g.name === 'string' ? g.name.replace(/ models$/i, '') : ''
          if (!groupName || !Array.isArray(g.buckets)) return []
          return g.buckets.flatMap((b) => {
            const left = typeof b.remaining_fraction === 'number' ? b.remaining_fraction : Number.NaN
            const resetsAt = typeof b.reset_time === 'string' ? Date.parse(b.reset_time) : Number.NaN
            if (Number.isNaN(left) || Number.isNaN(resetsAt)) return []
            const isFiveHour = b.window === '5h' || (typeof b.name === 'string' && /five hour/i.test(b.name))
            const name: PlanWindowName = isFiveHour ? 'five_hour' : 'week'
            return [{ name, usedPct: Math.round((1 - left) * 100), resetsAt, label: groupName }]
          })
        })
        if (windows.length > 0) return sortAgyWindows(windows)
      }
      if (typeof parsed.response === 'string') return parseAgyUsageText(parsed.response)
    } catch {
      return parseAgyUsageText(stdout)
    }
  }
  return parseAgyUsageText(stdout)
}

const AGY_ACCOUNTS_DIR = join(PATHS.ROOT, 'antigravity-accounts')
const AGY_HIDDEN_FILE = join(PATHS.ROOT, 'antigravity-main-hidden')
const AGY_DEFAULT_ID = 'default'

function googleEmail(home: string): string {
  try {
    const j = JSON.parse(readFileSync(join(home, '.gemini', 'google_accounts.json'), 'utf-8')) as { active?: unknown }
    return typeof j.active === 'string' ? j.active : ''
  } catch {
    return ''
  }
}

const AGY_INSTALL_TIMEOUT_MS = 5 * 60_000

function runAgy(bin: string, home: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawnCli(bin, args, {
      env: { ...shell.env(), HOME: home, MM_INTERNAL_RUN: 'plan-usage' },
      cwd: tmpdir(),
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let out = ''
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    const timer = setTimeout(() => child.kill(), AGY_USAGE_TIMEOUT_MS)
    child.on('error', () => resolve(''))
    child.on('close', () => {
      clearTimeout(timer)
      resolve(out)
    })
  })
}

function agyHomes(): Array<{ id: string; home: string }> {
  const extra = existsSync(AGY_ACCOUNTS_DIR)
    ? readdirSync(AGY_ACCOUNTS_DIR).sort().map((id) => ({ id, home: join(AGY_ACCOUNTS_DIR, id) }))
    : []
  return [...(existsSync(AGY_HIDDEN_FILE) ? [] : [{ id: AGY_DEFAULT_ID, home: homedir() }]), ...extra]
}

async function readAgyAccount(bin: string, id: string, home: string): Promise<AntigravityPlan> {
  const [usageJson, credits] = await Promise.all([runAgy(bin, home, ['usage', '--json']), runAgy(bin, home, ['-p', '/credits'])])
  let windows = parseAgyUsage(usageJson)
  if (windows.length === 0) windows = parseAgyUsage(await runAgy(bin, home, ['-p', '/usage']))
  const left = /^Remaining credits\t(\d+)/m.exec(credits)?.[1]
  return {
    id,
    main: id === AGY_DEFAULT_ID,
    email: googleEmail(home),
    windows,
    credits: left === undefined ? null : Number(left),
    upgradeUrl: /^Upgrade\t(https:\/\/\S+)/m.exec(credits)?.[1] ?? ''
  }
}

export async function antigravityPlans(): Promise<AntigravityPlan[]> {
  const bin = resolveBinary('agy')
  if (!bin) return []
  return Promise.all(agyHomes().map((h) => readAgyAccount(bin, h.id, h.home)))
}

function installAgy(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('/bin/bash', ['-c', `curl -fsSL ${CONFIG.ANTIGRAVITY_INSTALL_URL} | bash`], { env: shell.env(), cwd: homedir(), stdio: 'ignore' })
    const timer = setTimeout(() => child.kill(), AGY_INSTALL_TIMEOUT_MS)
    child.on('error', () => resolve(false))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

const q = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`

function openAgyInTerminal(bin: string, home: string | null): void {
  const command = home ? `HOME=${q(home)} ${q(bin)}` : q(bin)
  const script = `tell application "Terminal" to do script ${JSON.stringify(command)}\ntell application "Terminal" to activate`
  spawn('osascript', ['-e', script], { stdio: 'ignore' }).on('error', () => {})
}

export async function addAntigravityAccount(): Promise<{ plans: AntigravityPlan[]; error: string | null; signingIn: boolean }> {
  if (!resolveBinary('agy')) {
    const ok = await installAgy()
    clearBinaryCache()
    if (!ok || !resolveBinary('agy')) return { plans: [], error: "Couldn't install Antigravity. Check your internet and try again.", signingIn: false }
  }
  const bin = resolveBinary('agy') ?? ''
  if (existsSync(AGY_HIDDEN_FILE)) {
    rmSync(AGY_HIDDEN_FILE, { force: true })
    const back = await antigravityPlans()
    if (back.find((p) => p.main)?.windows.length) return { plans: back, error: null, signingIn: false }
  }
  const plans = await antigravityPlans()
  const unsigned = plans.find((p) => p.windows.length === 0)
  if (unsigned?.id === AGY_DEFAULT_ID) {
    openAgyInTerminal(bin, null)
  } else {
    const id = unsigned?.id ?? Date.now().toString(36)
    const home = join(AGY_ACCOUNTS_DIR, id)
    mkdirSync(home, { recursive: true })
    openAgyInTerminal(bin, home)
  }
  return { plans, error: null, signingIn: true }
}

export async function reconnectAntigravityAccount(id: string): Promise<AntigravityPlan[]> {
  const bin = resolveBinary('agy')
  const home = id === AGY_DEFAULT_ID ? null : join(AGY_ACCOUNTS_DIR, id)
  if (bin && (home === null || (/^[a-z0-9]+$/.test(id) && existsSync(home)))) openAgyInTerminal(bin, home)
  return antigravityPlans()
}

export async function removeAntigravityAccount(id: string): Promise<AntigravityPlan[]> {
  if (id === AGY_DEFAULT_ID) writeFileSync(AGY_HIDDEN_FILE, '', 'utf-8')
  const home = join(AGY_ACCOUNTS_DIR, id)
  if (id !== AGY_DEFAULT_ID && /^[a-z0-9]+$/.test(id) && existsSync(home)) rmSync(home, { recursive: true, force: true })
  return antigravityPlans()
}

const GROK_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

function parseGrokReset(raw: string, now: number): number {
  const m = /^Next reset:\s*([A-Za-z]+)\s+(\d+),\s*(\d{1,2}):(\d{2})/m.exec(raw)
  if (!m) return 0
  const month = GROK_MONTHS.indexOf(m[1].toLowerCase())
  if (month < 0) return 0
  const base = new Date(now)
  const year = base.getFullYear()
  let ts = new Date(year, month, Number(m[2]), Number(m[3]), Number(m[4])).getTime()
  if (ts < now - 24 * 60 * 60 * 1000) ts = new Date(year + 1, month, Number(m[2]), Number(m[3]), Number(m[4])).getTime()
  return Number.isFinite(ts) ? ts : 0
}

export async function grokPlan(): Promise<GrokPlan | null> {
  const bin = resolveBinary('grok')
  if (!bin) return null
  const home = homedir()
  const [whoami, usage] = await Promise.all([runAgy(bin, home, ['whoami']), runAgy(bin, home, ['usage'])])
  const email = /Logged in as\s+([^\r\n]+)/i.exec(whoami)?.[1]?.trim() ?? ''
  const pct = /^Weekly limit:\s*(\d+(?:\.\d+)?)%/m.exec(usage)?.[1]
  if (!email || pct === undefined) return null
  const tier = /^Plan:\s*(.+)$/m.exec(usage)?.[1]?.trim() ?? ''
  const resetsAt = parseGrokReset(usage, Date.now())
  return {
    email,
    tier,
    windows: [{ name: 'week', usedPct: Number(pct), resetsAt }]
  }
}
