import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (err: Error | null, stdout: string, stderr: string) => void

const h = vi.hoisted(() => ({ home: '', calls: [] as string[][], tmuxGlobalEnv: '' }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => h.home }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (_cmd: string, args: string[], _opts: unknown, cb: Cb) => {
    h.calls.push(args)
    if (args[0] === 'show-environment') return cb(null, h.tmuxGlobalEnv, '')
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
const command = (): string[] => {
  const args = h.calls.find((a) => a[0] === 'new-session') ?? []
  const cmd = args.slice(args.indexOf('#{pane_id}') + 1)
  return cmd[0] === '/bin/sh' && cmd[1] === '-c' ? cmd.slice(4) : cmd
}
const unsetNames = (cmd: string[]): string[] => cmd.flatMap((a, i) => (cmd[i - 1] === '-u' ? [a] : []))

beforeEach(() => {
  for (const name of Object.keys(process.env)) {
    if (isAgentMarkerEnv(name) || name.startsWith('CMUX_') || name === '__CFBundleIdentifier') {
      vi.stubEnv(name, undefined)
    }
  }
  h.home = mkdtempSync(join(tmpdir(), 'mm-inherit-'))
  h.calls = []
  h.tmuxGlobalEnv = ''
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(h.home, { recursive: true, force: true })
})

describe('a resumed agent does not inherit another agent session from tmux', () => {
  it('unsets every agent marker the tmux server carries globally before the CLI runs', async () => {
    h.tmuxGlobalEnv = 'PATH=/usr/bin\nCLAUDECODE=1\nCLAUDE_CODE_SESSION_ID=foreign-id\nCODEX_THREAD_ID=t1\n-REMOVED_VAR\n'
    await startNewAgent(sink, '', 'claude', { reveal: false, resume: 'mine-123' })
    const cmd = command()
    expect(cmd[0]).toBe('/usr/bin/env')
    expect(unsetNames(cmd).sort()).toEqual(['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID'])
    expect(cmd.slice(cmd.indexOf('/bin/claude'))).toEqual(['/bin/claude', '--resume', 'mine-123'])
  })

  it('also unsets agent markers MightyMouse itself was started with', async () => {
    vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', 'cli')
    await startNewAgent(sink, 'hi', 'claude', { reveal: false })
    expect(unsetNames(command())).toEqual(['CLAUDE_CODE_ENTRYPOINT'])
  })

  it('keeps the Claude login token so the agent stays signed in', async () => {
    h.tmuxGlobalEnv = 'CLAUDE_CODE_OAUTH_TOKEN=tok\nCLAUDECODE=1\n'
    await startNewAgent(sink, 'hi', 'claude', { reveal: false })
    expect(unsetNames(command())).toEqual(['CLAUDECODE'])
  })

  it('lists each name once and puts caller env after the unsets', async () => {
    vi.stubEnv('CLAUDECODE', '1')
    h.tmuxGlobalEnv = 'CLAUDECODE=1\n'
    await startNewAgent(sink, 'hi', 'claude', { reveal: false, env: { HOME: '/tmp/h' } })
    expect(command().slice(0, 5)).toEqual(['/usr/bin/env', '-u', 'CLAUDECODE', 'HOME=/tmp/h', '/bin/claude'])
  })

  it('unsets inherited CMUX_* and __CFBundleIdentifier vars from tmux global env', async () => {
    h.tmuxGlobalEnv = 'PATH=/usr/bin\nCMUX_WORKSPACE_ID=ws-1\nCMUX_BUNDLE_ID=com.cmuxterm.app\n__CFBundleIdentifier=com.cmuxterm.app\n'
    await startNewAgent(sink, 'hi', 'claude', { reveal: false })
    expect(unsetNames(command()).sort()).toEqual(['CMUX_BUNDLE_ID', 'CMUX_WORKSPACE_ID', '__CFBundleIdentifier'])
  })

  it('adds no env launcher when nothing needs unsetting', async () => {
    h.tmuxGlobalEnv = 'PATH=/usr/bin\n'
    await startNewAgent(sink, 'hi', 'claude', { reveal: false })
    expect(command()).toEqual(['/bin/claude', 'hi'])
  })
})
