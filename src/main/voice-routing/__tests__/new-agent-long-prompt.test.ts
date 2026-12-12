import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (err: (Error & { killed?: boolean }) | null, stdout: string, stderr: string) => void

const h = vi.hoisted(() => ({
  home: '',
  calls: [] as string[][],
  loaded: [] as string[],
  spawnError: null as { message: string; stderr: string; killed?: boolean } | null
}))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => h.home }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (_cmd: string, args: string[], _opts: unknown, cb: Cb) => {
    h.calls.push(args)
    if (args[0] === 'load-buffer') h.loaded.push(readFileSync(args[args.length - 1], 'utf8'))
    if (args[0] === 'new-session' && h.spawnError) {
      const err = Object.assign(new Error(h.spawnError.message), { killed: h.spawnError.killed })
      return cb(err, '', h.spawnError.stderr)
    }
    cb(null, args[0] === 'new-session' ? '%42\n' : '', '')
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
const LONG = `fix "this" and \`that\` $(echo pwned) it's ok\nline two ${'x'.repeat(20_000)}`
const spawned = (): string[] => h.calls.find((a) => a[0] === 'new-session') ?? []
const afterFormat = (args: string[]): string[] => args.slice(args.indexOf('#{pane_id}') + 1)
const agentArgv = (args: string[]): string[] => afterFormat(args).slice(4)

beforeEach(() => {
  for (const name of Object.keys(process.env).filter(isAgentMarkerEnv)) vi.stubEnv(name, undefined)
  h.home = mkdtempSync(join(tmpdir(), 'mm-long-'))
  h.calls = []
  h.loaded = []
  h.spawnError = null
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(h.home, { recursive: true, force: true })
})

describe('starting an agent with a long prompt', () => {
  it('hands a short prompt over as the last argv entry', async () => {
    expect(await startNewAgent(sink, 'fix the build', 'claude', { reveal: false })).toMatchObject({ ok: true, pane: '%42' })
    expect(agentArgv(spawned())).toEqual(['/bin/claude', 'fix the build'])
  })

  it('moves a prompt past the tmux limit into a file the shell reads back word for word', async () => {
    expect(await startNewAgent(sink, LONG, 'claude', { reveal: false })).toMatchObject({ ok: true, pane: '%42' })
    const cmd = afterFormat(spawned())
    expect(cmd.join(' ').length).toBeLessThan(8000)
    expect(cmd.slice(0, 2)).toEqual(['/bin/sh', '-c'])
    const file = cmd[4]
    expect(readFileSync(file, 'utf8')).toBe(LONG)

    const runnable = cmd.flatMap((a) => (a === '/bin/claude' ? ['/usr/bin/printf', '%s'] : [a]))
    const out = execFileSync(runnable[0], runnable.slice(1), { encoding: 'utf8', maxBuffer: 1 << 20, env: { ...process.env, MM_EARLY_EXIT_SECS: '0' } })
    expect(out).toBe(LONG)
    expect(existsSync(file)).toBe(false)
  })

  it('pastes a long message into a plain terminal through a buffer file, then deletes the file', async () => {
    await startNewAgent(sink, LONG, 'tmux', { reveal: false })
    expect(h.calls.some((a) => a.includes('send-keys'))).toBe(false)
    const load = h.calls.find((a) => a[0] === 'load-buffer') ?? []
    expect(h.loaded).toEqual([LONG])
    expect(h.calls.find((a) => a[0] === 'paste-buffer')).toEqual(['paste-buffer', '-p', '-d', '-b', load[2], '-t', '%42'])
    expect(existsSync(load[load.length - 1])).toBe(false)
  })

  it('types a short message into a plain terminal literally, with no Enter', async () => {
    await startNewAgent(sink, 'ls -la', 'tmux', { reveal: false })
    expect(h.calls.find((a) => a[0] === 'send-keys')).toEqual(['send-keys', '-t', '%42', '-l', 'ls -la'])
  })

  it("reports tmux's own first error line when the terminal does not start", async () => {
    h.spawnError = { message: 'Command failed: tmux new-session', stderr: 'command too long\nusage: ...' }
    expect(await startNewAgent(sink, 'hi', 'claude', { reveal: false })).toEqual({ ok: false, reason: 'spawn-failed', detail: 'command too long' })
  })

  it('says it timed out when tmux was killed without saying anything', async () => {
    h.spawnError = { message: 'Command failed', stderr: '', killed: true }
    expect(await startNewAgent(sink, 'hi', 'claude', { reveal: false })).toEqual({ ok: false, reason: 'spawn-failed', detail: 'timed out' })
  })
})
