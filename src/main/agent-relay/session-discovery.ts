import { existsSync } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeConfigRoots } from './session-transcript'

export interface DiscoveredFolder {
  folder: string
  sessions: number
  lastAt: number
  harnesses: Array<'claude' | 'codex'>
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const MIN_SESSIONS = 2
const BUDGET_MS = 2500
const HEAD_BYTES = 16 * 1024
const CWD_RE = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/

async function head(file: string): Promise<string> {
  let fh
  try {
    fh = await open(file, 'r')
    const buf = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } catch {
    return ''
  } finally {
    await fh?.close()
  }
}

function cwdIn(text: string): string {
  const m = CWD_RE.exec(text)
  if (!m) return ''
  try {
    return JSON.parse(`"${m[1]}"`) as string
  } catch {
    return ''
  }
}

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

type Tally = Map<string, DiscoveredFolder>

function count(tally: Tally, folder: string, at: number, harness: 'claude' | 'codex'): void {
  const row = tally.get(folder) ?? { folder, sessions: 0, lastAt: 0, harnesses: [] }
  row.sessions += 1
  row.lastAt = Math.max(row.lastAt, at)
  if (!row.harnesses.includes(harness)) row.harnesses.push(harness)
  tally.set(folder, row)
}

async function scanClaude(tally: Tally, since: number, deadline: number): Promise<void> {
  for (const root of claudeConfigRoots(homedir()))
    await scanClaudeProjects(join(root, 'projects'), tally, since, deadline)
}

async function scanClaudeProjects(
  root: string,
  tally: Tally,
  since: number,
  deadline: number
): Promise<void> {
  for (const dir of await list(root)) {
    if (Date.now() > deadline) return
    if (dir.startsWith('-private-') || dir.startsWith('-tmp')) continue
    const full = join(root, dir)
    try {
      if ((await stat(full)).mtimeMs < since) continue
    } catch {
      continue
    }
    const stats = await Promise.all(
      (await list(full))
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) =>
          stat(join(full, name)).then(
            (st) => ({ file: join(full, name), at: st.mtimeMs }),
            () => null
          )
        )
    )
    const recent = stats.filter((r): r is { file: string; at: number } => r !== null && r.at >= since)
    if (recent.length === 0) continue
    recent.sort((a, b) => b.at - a.at)
    let folder = ''
    for (const r of recent.slice(0, 3)) {
      folder = cwdIn(await head(r.file))
      if (folder) break
    }
    if (!folder) continue
    for (const r of recent) count(tally, folder, r.at, 'claude')
  }
}

async function scanCodex(tally: Tally, since: number, deadline: number): Promise<void> {
  const root = join(homedir(), '.codex', 'sessions')
  for (let day = Date.now(); day >= since; day -= 24 * 60 * 60 * 1000) {
    if (Date.now() > deadline) return
    const d = new Date(day)
    const dir = join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
    for (const name of await list(dir)) {
      if (!name.endsWith('.jsonl') || Date.now() > deadline) continue
      const text = await head(join(dir, name))
      if (/"source"\s*:\s*"exec"/.test(text.split('\n')[0] ?? '')) continue
      const folder = cwdIn(text)
      if (folder) count(tally, folder, day, 'codex')
    }
  }
}

function isWorkFolder(folder: string): boolean {
  const home = homedir()
  if (folder === home || folder === '/' || !folder.startsWith(home)) return false
  if (/\/(\.|tmp\b|private\/tmp|Library\/|node_modules\/)/.test(folder.slice(home.length))) return false
  return existsSync(folder)
}

export async function discoverAgentFolders(): Promise<DiscoveredFolder[]> {
  const since = Date.now() - WINDOW_MS
  const deadline = Date.now() + BUDGET_MS
  const tally: Tally = new Map()
  await scanClaude(tally, since, deadline)
  await scanCodex(tally, since, deadline)
  return [...tally.values()]
    .filter((row) => row.sessions >= MIN_SESSIONS && isWorkFolder(row.folder))
    .sort((a, b) => b.lastAt - a.lastAt)
}
