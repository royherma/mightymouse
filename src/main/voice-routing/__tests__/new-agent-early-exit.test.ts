import { spawnSync } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (err: (Error & { killed?: boolean }) | null, stdout: string, stderr: string) => void

const h = vi.hoisted(() => ({ home: '', calls: [] as string[][], spawnError: null as { message: string; stderr: string } | null }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => h.home }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (_cmd: string, args: string[], _opts: unknown, cb: Cb) => {
    h.calls.push(args)
    if (args[0] === 'new-session' && h.spawnError) return cb(new Error(h.spawnError.message), '', h.spawnError.stderr)
    cb(null, args[0] === 'new-session' ? '%7\n' : '', '')
  }
}))
vi.mock('../../platform', async () => ({
  resolveBinary: (name: string) => `/bin/${name}`,
  isAgentMarkerEnv: (await import('../../platform/macos/shell')).isAgentMarkerEnv
}))
vi.mock('../../agent-relay/origin-resolver', () => ({ cmuxPath: () => null }))
vi.mock('../agent-sinks', () => ({ projectIdentityPhrase: () => '' }))

const { startNewAgent } = await import('../new-agent-sink')
const { isAgentMarkerEnv } = await import('../../platform/macos/shell')

const sink = { kind: 'new-agent', id: 'new-agent:x', label: 'x', project: 'My App', cwd: '/tmp', hostBundleId: '' } as unknown as Parameters<typeof startNewAgent>[0]

async function runInPane(fakeAgent: string, earlyExitSecs = '5'): Promise<{ out: string; code: number | null }> {
  expect(await startNewAgent(sink, 'fix the build', 'claude', { reveal: false })).toMatchObject({ ok: true, pane: '%7' })
  const spawned = h.calls.find((a) => a[0] === 'new-session') ?? []
  const cmd = spawned.slice(spawned.indexOf('#{pane_id}') + 1).flatMap((a) => (a === '/bin/claude' ? ['/bin/sh', '-c', fakeAgent, 'claude'] : [a]))
  const r = spawnSync(cmd[0], cmd.slice(1), {
    encoding: 'utf8',
    env: { ...process.env, SHELL: '/bin/echo', MM_EARLY_EXIT_SECS: earlyExitSecs },
    input: ''
  })
  return { out: r.stdout + r.stderr, code: r.status }
}

beforeEach(() => {
  for (const name of Object.keys(process.env).filter(isAgentMarkerEnv)) vi.stubEnv(name, undefined)
  vi.stubEnv('SHELL', '/bin/echo')
  h.home = mkdtempSync(join(tmpdir(), 'mm-early-'))
  h.calls = []
  h.spawnError = null
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(h.home, { recursive: true, force: true })
})

describe('every way a new agent launch can end', () => {
  it('spawn fails: the error shown is what tmux said', async () => {
    h.spawnError = { message: 'Command failed: tmux', stderr: 'no server running on /tmp/tmux-501/default\n' }
    const result = await startNewAgent(sink, 'hi', 'claude', { reveal: false })
    expect(result).toEqual({ ok: false, reason: 'spawn-failed', detail: 'no server running on /tmp/tmux-501/default' })
    expect(h.calls.slice(h.calls.findIndex((a) => a[0] === 'new-session') + 1)).toEqual([])
  })

  it('exits at once with an error: keeps the pane open with its error and exit code', async () => {
    const { out } = await runInPane(`echo "Error: model 'gemini-4-neon' not found" >&2; exit 3`)
    expect(out).toContain("Error: model 'gemini-4-neon' not found")
    expect(out).toContain('Claude stopped (exit code 3). Its last output is above.')
    expect(out).toContain('-l')
  })

  it('exits at once with code 0: still keeps the pane open and says it stopped', async () => {
    const { out } = await runInPane('echo "nothing to do"; exit 0')
    expect(out).toContain('nothing to do')
    expect(out).toContain('Claude stopped (exit code 0)')
  })

  it('exits with an error after running a while: keeps the output and the exit code', async () => {
    const { out } = await runInPane('echo "working on it"; echo "crashed: out of memory" >&2; exit 2', '0')
    expect(out).toContain('crashed: out of memory')
    expect(out).toContain('Claude stopped (exit code 2)')
  })

  it('runs normally: gets the prompt word for word, its exit code passes through, nothing added', async () => {
    const { out, code } = await runInPane('printf %s "$1"', '0')
    expect(out).toBe('fix the build')
    expect(code).toBe(0)
  })
})
