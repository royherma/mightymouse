/**
 * One-click MCP client setup — detect which
 * agent clients exist on this Mac and write our server entry into their config,
 * so the user never opens a config file to use `mightymouse-code`.
 *
 * Every client gets the same stdio command, so there is one entry to write in
 * four file formats. Writes are merge-only and back the original up first: these
 * are files the user's other tools own, and clobbering one breaks every OTHER
 * MCP server they had configured.
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../shared/config'
import type { McpClientId, McpClientState } from '../../shared/types'

export const SERVER_KEY = 'mightymouse-code'
const COMMAND = 'npx'
const ARGS = ['-y', 'mightymouse-code']
const CODEX_RELAY_ENV = ['TMUX', 'TMUX_PANE', 'CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CMUX_WORKSPACE_ID', 'CMUX_TAB_ID', 'CMUX_BUNDLE_ID', 'TERM_PROGRAM', '__CFBundleIdentifier', 'MM_PTY_ID']

type Client = {
  id: McpClientId
  label: string
  /** Resolved per call, never at module load — the home dir is not ours to cache. */
  path: () => string
  /** Reads the file and reports whether our entry is already present and correct. */
  isConfigured: (raw: string) => boolean
  /** Returns the full new file contents with our entry merged in. */
  merge: (raw: string) => string
}

function jsonClient(
  id: McpClientId,
  label: string,
  path: () => string,
  key: 'mcpServers' | 'servers'
): Client {
  return {
    id,
    label,
    path,
    // Claude Code writes a per-PROJECT bucket for anything added without
    // `--scope user`, so a root-only check reports "not set up" on a machine
    // that has been using the relay for weeks.
    isConfigured: (raw) => {
      const root = safeParseJson(raw)
      if (!root) return false
      if (root[key]?.[SERVER_KEY]?.command === COMMAND) return true
      const projects = root.projects
      if (!projects || typeof projects !== 'object') return false
      return Object.values(projects).some((p) => {
        const entry = (p as Record<string, Record<string, { command?: unknown }>> | null)?.[key]?.[SERVER_KEY]
        return entry?.command === COMMAND
      })
    },
    merge: (raw) => {
      // Unparseable ⇒ refuse. Starting from {} would write a valid file that
      // silently drops every OTHER server the user had configured.
      const root = safeParseJson(raw)
      if (!root) throw new Error(`${label} config isn't valid JSON - fix it and try again.`)
      const bucket = (root[key] ??= {})
      bucket[SERVER_KEY] = { command: COMMAND, args: ARGS }
      // 2-space + trailing newline matches what these clients write themselves,
      // so our merge doesn't show up as a whole-file diff in the user's editor.
      return JSON.stringify(root, null, 2) + '\n'
    }
  }
}

type McpEntry = { command?: unknown; args?: unknown }
type McpBucket = Record<string, McpEntry>
type McpConfigJson = {
  mcpServers?: McpBucket
  servers?: McpBucket
  projects?: Record<string, { mcpServers?: McpBucket; servers?: McpBucket }>
}

function safeParseJson(raw: string): McpConfigJson | null {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as McpConfigJson) : null
  } catch {
    return null
  }
}

const CODEX_BLOCK =
  `\n[mcp_servers.${SERVER_KEY}]\n` +
  `command = "${COMMAND}"\n` +
  `args = [${ARGS.map((a) => `"${a}"`).join(', ')}]\n` +
  `env_vars = ${JSON.stringify(CODEX_RELAY_ENV)}\n`

export function codexRelayArgs(): string[] {
  const path = join(homedir(), '.codex', 'config.toml')
  if (!existsSync(path)) return []
  const raw = readFileSync(path, 'utf8')
  const header = /^\[mcp_servers\.mightymouse-code\][^\n]*\n/m.exec(raw)
  if (!header) return []
  const block = raw.slice(header.index + header[0].length).split(/^\[/m)[0]
  const existing = block.match(/^\s*env_vars\s*=\s*\[([\s\S]*?)\]/m)?.[1]?.trim().replace(/,\s*$/, '') ?? ''
  return ['-c', `mcp_servers.${SERVER_KEY}.env_vars=[${existing ? `${existing},\n` : ''}${CODEX_RELAY_ENV.map((name) => JSON.stringify(name)).join(',')}]`]
}

const CLIENTS: Client[] = [
  jsonClient('claude-code', 'Claude Code', () => join(homedir(), '.claude.json'), 'mcpServers'),
  jsonClient('cursor', 'Cursor', () => join(homedir(), '.cursor', 'mcp.json'), 'mcpServers'),
  {
    id: 'grok-build',
    label: 'Grok Build',
    path: () => join(homedir(), '.grok', 'config.toml'),
    isConfigured: (raw) => new RegExp(`^\\[mcp_servers\\.(?:"${SERVER_KEY}"|${SERVER_KEY})\\]`, 'm').test(raw),
    merge: (raw) =>
      (raw.endsWith('\n') ? raw : raw + '\n') +
      `\n[mcp_servers.${SERVER_KEY}]\ncommand = "${COMMAND}"\nargs = [${ARGS.map((a) => `"${a}"`).join(', ')}]\nenabled = true\n`
  },
  jsonClient(
    'vscode',
    'VS Code',
    () => join(homedir(), 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
    'servers'
  ),
  {
    id: 'codex',
    label: 'Codex',
    path: () => join(homedir(), '.codex', 'config.toml'),
    // Deliberately not a TOML parse: Codex's config is hand-edited and full of
    // comments a round-trip through a parser would drop. A section header match
    // is enough to answer "is ours already here?", and appending is enough to
    // add it -- TOML tables are order-independent.
    isConfigured: (raw) => new RegExp(`^\\[mcp_servers\\.${SERVER_KEY}\\]`, 'm').test(raw),
    merge: (raw) => (raw.endsWith('\n') ? raw : raw + '\n') + CODEX_BLOCK
  }
]

export function relayCommand(): string[] {
  const claudeConfig = join(homedir(), '.claude.json')
  const raw = existsSync(claudeConfig) ? readFileSync(claudeConfig, 'utf8') : ''
  const entry = safeParseJson(raw)?.mcpServers?.[SERVER_KEY]
  return typeof entry?.command === 'string'
    ? [entry.command, ...(Array.isArray(entry.args) ? entry.args : [])]
    : [COMMAND, ...ARGS]
}

export function antigravityHasRelay(home: string): boolean {
  const path = join(home, '.gemini', 'config', 'mcp_config.json')
  return existsSync(path) && !!safeParseJson(readFileSync(path, 'utf8'))?.mcpServers?.[SERVER_KEY]
}

export function grokHasRelay(home: string): boolean {
  const toml = join(home, '.grok', 'config.toml')
  if (existsSync(toml) && new RegExp(`\\[mcp_servers\\.(?:"${SERVER_KEY}"|${SERVER_KEY})\\]`).test(readFileSync(toml, 'utf8'))) return true
  const json = join(home, '.grok', 'mcp.json')
  return existsSync(json) && !!safeParseJson(readFileSync(json, 'utf8'))?.mcpServers?.[SERVER_KEY]
}

const GROK_PROGRESS_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PreCompact',
  'PostCompact',
  'Stop',
  'StopCancelled',
  'StopFailure',
  'SessionEnd'
] as const

export function ensureGrokHooks(home: string): void {
  const dir = join(home, '.grok', 'hooks')
  const file = join(dir, 'mightymouse-progress.json')
  const url = `http://127.0.0.1:${CONFIG.AGENT_RELAY.MCP_PORT}${CONFIG.AGENT_RELAY.ACTIVE_ROUTE}`
  const entry = [{ hooks: [{ type: 'http', url, timeout: 2 }] }]
  const next = JSON.stringify({ hooks: Object.fromEntries(GROK_PROGRESS_EVENTS.map((ev) => [ev, entry])) }, null, 2) + '\n'
  try {
    if (existsSync(file) && readFileSync(file, 'utf8') === next) return
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, next, 'utf8')
  } catch {
    return
  }
}

export function addCursorRelay(home: string): void {
  const path = join(home, '.cursor', 'mcp.json')
  const root = existsSync(path) ? safeParseJson(readFileSync(path, 'utf8')) : {}
  if (!root || root.mcpServers?.[SERVER_KEY]) return
  const [command, ...args] = relayCommand()
  root.mcpServers = { ...root.mcpServers, [SERVER_KEY]: { command, args } }
  mkdirSync(join(home, '.cursor'), { recursive: true })
  writeFileSync(path, JSON.stringify(root, null, 2) + '\n', 'utf8')
}

export function directMcpUrl(): string {
  return `http://127.0.0.1:${CONFIG.AGENT_RELAY.MCP_PORT}${CONFIG.AGENT_RELAY.MCP_ROUTE}`
}

export interface DirectMcpIdentity {
  from: string
  cwd: string
  sessionId?: string
}

export function directMcpHeaders(id: DirectMcpIdentity): Record<string, string> {
  const headers: Record<string, string> = {
    [CONFIG.AGENT_RELAY.IDENTITY_HEADER]: id.from,
    [CONFIG.AGENT_RELAY.CWD_HEADER]: id.cwd
  }
  if (id.sessionId) headers[CONFIG.AGENT_RELAY.SESSION_HEADER] = id.sessionId
  return headers
}

export function claudeDirectRelayArgs(id: DirectMcpIdentity): string[] {
  return [
    '--mcp-config',
    JSON.stringify({
      mcpServers: {
        [SERVER_KEY]: {
          type: 'http',
          url: directMcpUrl(),
          headers: directMcpHeaders(id)
        }
      }
    })
  ]
}

export function codexDirectRelayArgs(id: DirectMcpIdentity): string[] {
  const args: string[] = []
  const path = join(homedir(), '.codex', 'config.toml')
  if (existsSync(path)) {
    const raw = readFileSync(path, 'utf8')
    if (new RegExp(`^\\[mcp_servers\\.${SERVER_KEY}\\]`, 'm').test(raw)) {
      args.push('-c', `mcp_servers.${SERVER_KEY}.enabled=false`)
    }
  }
  const hdrs = Object.entries(directMcpHeaders(id))
    .map(([k, v]) => `${JSON.stringify(k)}=${JSON.stringify(v)}`)
    .join(',')
  args.push('-c', `mcp_servers.mightymouse={url=${JSON.stringify(directMcpUrl())},http_headers={${hdrs}}}`)
  return args
}

export function opencodeRelayEnv(
  extra: Record<string, unknown> = {},
  direct?: DirectMcpIdentity
): Record<string, string> {
  const entry = direct
    ? { type: 'remote', url: directMcpUrl(), headers: directMcpHeaders(direct), enabled: true }
    : { type: 'local', command: relayCommand(), enabled: true }
  const mcp = { [SERVER_KEY]: entry }
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...extra, mcp }) }
}

/** Detected clients only — an absent config file means that client isn't installed. */
export function detectMcpClients(): McpClientState[] {
  const found: McpClientState[] = []
  for (const client of CLIENTS) {
    const path = client.path()
    if (!existsSync(path)) continue
    let configured = false
    try {
      configured = client.isConfigured(readFileSync(path, 'utf8'))
    } catch {
      configured = false
    }
    found.push({ id: client.id, label: client.label, path, configured })
  }
  return found
}

export function configureMcpClient(id: McpClientId): { ok: true } | { ok: false; detail: string } {
  const client = CLIENTS.find((c) => c.id === id)
  if (!client) return { ok: false, detail: 'Unknown client.' }
  const path = client.path()
  if (!existsSync(path)) return { ok: false, detail: `${client.label} isn't set up on this Mac.` }

  try {
    const raw = readFileSync(path, 'utf8')
    if (client.isConfigured(raw)) return { ok: true }
    const merged = client.merge(raw)
    copyFileSync(path, `${path}.mightymouse-backup`)
    writeFileSync(path, merged, 'utf8')
    return { ok: true }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) }
  }
}
