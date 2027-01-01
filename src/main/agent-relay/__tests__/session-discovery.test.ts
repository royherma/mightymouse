import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ home: '' }))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => h.home
}))

const { discoverAgentFolders } = await import('../session-discovery')

const DAY = 24 * 60 * 60 * 1000

function work(rel: string): string {
  const dir = join(h.home, rel)
  mkdirSync(dir, { recursive: true })
  return dir
}

function claudeSession(project: string, name: string, cwd: string, ageMs = 0, login = '.claude'): void {
  const dir = join(h.home, login, 'projects', project)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name}.jsonl`)
  writeFileSync(file, `{"type":"summary"}\n{"type":"user","cwd":${JSON.stringify(cwd)},"message":"hi"}\n`)
  if (ageMs) {
    const at = (Date.now() - ageMs) / 1000
    utimesSync(file, at, at)
  }
}

function codexSession(name: string, cwd: string, source = 'cli'): void {
  const d = new Date()
  const dir = join(h.home, '.codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.jsonl`), `{"type":"session_meta","payload":{"source":"${source}","cwd":${JSON.stringify(cwd)}}}\n`)
}

beforeEach(() => {
  h.home = mkdtempSync(join(tmpdir(), 'mm-discovery-'))
})

afterEach(() => {
  rmSync(h.home, { recursive: true, force: true })
})

describe('discoverAgentFolders', () => {
  it('finds a folder with two recent Claude Code sessions', async () => {
    const app = work('code/app')
    claudeSession('-code-app', 'a', app)
    claudeSession('-code-app', 'b', app)
    expect(await discoverAgentFolders()).toEqual([expect.objectContaining({ folder: app, sessions: 2, harnesses: ['claude'] })])
  })

  it('counts sessions from every Claude login', async () => {
    const app = work('code/app')
    claudeSession('-code-app', 'a', app)
    claudeSession('-code-app', 'b', app, 0, '.claude-work')
    expect(await discoverAgentFolders()).toEqual([expect.objectContaining({ folder: app, sessions: 2 })])
  })

  it('a single session is not enough to offer the folder', async () => {
    claudeSession('-code-once', 'a', work('code/once'))
    expect(await discoverAgentFolders()).toEqual([])
  })

  it('sessions older than 30 days do not count', async () => {
    const old = work('code/old')
    claudeSession('-code-old', 'a', old)
    claudeSession('-code-old', 'b', old, 31 * DAY)
    expect(await discoverAgentFolders()).toEqual([])
  })

  it('skips home itself, dot folders, temp folders, folders outside home and folders that are gone', async () => {
    const cases: Array<[string, string]> = [
      ['-home', h.home],
      ['-dot', work('.config/tool')],
      ['-tmpish', work('tmp/scratch')],
      ['-lib', work('Library/Caches/x')],
      ['-outside', tmpdir()],
      ['-gone', join(h.home, 'code/deleted')]
    ]
    for (const [project, cwd] of cases) {
      claudeSession(project, 'a', cwd)
      claudeSession(project, 'b', cwd)
    }
    expect(await discoverAgentFolders()).toEqual([])
  })

  it('ignores Claude project dirs for /private and /tmp', async () => {
    const app = work('code/app')
    claudeSession('-private-var-x', 'a', app)
    claudeSession('-tmp-x', 'b', app)
    expect(await discoverAgentFolders()).toEqual([])
  })

  it('counts Codex sessions with Claude ones for the same folder, but not codex exec runs', async () => {
    const app = work('code/app')
    claudeSession('-code-app', 'a', app)
    codexSession('c1', app)
    codexSession('c2', app, 'exec')
    codexSession('c3', app, 'exec')
    expect(await discoverAgentFolders()).toEqual([expect.objectContaining({ folder: app, sessions: 2, harnesses: ['claude', 'codex'] })])
  })

  it('decodes an escaped cwd', async () => {
    const app = work('code/my "app"')
    claudeSession('-code-my-app', 'a', app)
    claudeSession('-code-my-app', 'b', app)
    expect((await discoverAgentFolders()).map((r) => r.folder)).toEqual([app])
  })

  it('lists the most recently used folder first', async () => {
    const older = work('code/older')
    const newer = work('code/newer')
    claudeSession('-code-older', 'a', older, 3 * DAY)
    claudeSession('-code-older', 'b', older, 2 * DAY)
    claudeSession('-code-newer', 'a', newer, DAY)
    claudeSession('-code-newer', 'b', newer)
    expect((await discoverAgentFolders()).map((r) => r.folder)).toEqual([newer, older])
  })
})
