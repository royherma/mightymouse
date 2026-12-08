import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ dir: '', bin: '', spawn: vi.fn() }))

vi.mock('child_process', async (orig) => ({ ...(await orig<typeof import('child_process')>()), spawn: h.spawn }))
vi.mock('../../store/paths', () => ({
  PATHS: {
    get ROOT() {
      return h.dir
    }
  }
}))
vi.mock('../../platform', () => ({ shell: { env: () => ({}) }, resolveBinary: () => null, clearBinaryCache: () => {} }))
vi.mock('../adapters', () => ({
  BACKENDS: {
    claude: {
      get binPath() {
        return h.bin
      },
      authArgs: ['auth', 'status']
    },
    codex: { binPath: '' }
  }
}))

const realPlatform = process.platform

function fakeChild(stdout: string): EventEmitter {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  setImmediate(() => {
    child.stdout.end(stdout)
    child.stderr.end()
    child.emit('close', 0)
  })
  return child
}

async function readClaudeAccount(platform: NodeJS.Platform, bin: string): Promise<{ email: string; plan: string } | null> {
  Object.defineProperty(process, 'platform', { value: platform })
  h.bin = bin
  h.dir = mkdtempSync(join(tmpdir(), 'mm-plan-win-'))
  vi.resetModules()
  const m = await import('../plan-logins')
  return m.planAccountFor('claude', '/logins/outside')
}

beforeEach(() => {
  h.spawn.mockReset()
  h.spawn.mockImplementation(() => fakeChild(JSON.stringify({ loggedIn: true, email: 'a@example.com', subscriptionType: 'max' })))
})
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform })
})

describe('plan login checks spawn the CLI in a way each platform accepts', () => {
  it('on Windows a .cmd shim goes through the shell, quoted, with no console window', async () => {
    const bin = 'C:\\Users\\Jo Smith\\AppData\\Roaming\\npm\\claude.cmd'
    const account = await readClaudeAccount('win32', bin)
    expect(account).toEqual({ email: 'a@example.com', plan: 'max' })
    const [cmd, args, opts] = h.spawn.mock.calls[0]
    expect(cmd).toBe(`"${bin}"`)
    expect(args).toEqual(['"auth"', '"status"'])
    expect(opts).toMatchObject({ shell: true, windowsHide: true, env: { CLAUDE_CONFIG_DIR: '/logins/outside' } })
  })

  it('on Windows the extension match ignores case and covers .bat', async () => {
    await readClaudeAccount('win32', 'C:\\npm\\CLAUDE.CMD')
    await readClaudeAccount('win32', 'C:\\npm\\claude.bat')
    expect(h.spawn.mock.calls.map(([cmd, , opts]) => [cmd, opts.shell])).toEqual([
      ['"C:\\npm\\CLAUDE.CMD"', true],
      ['"C:\\npm\\claude.bat"', true]
    ])
  })

  it('on Windows a real .exe is spawned directly, unquoted, without a shell', async () => {
    await readClaudeAccount('win32', 'C:\\tools\\claude.exe')
    const [cmd, args, opts] = h.spawn.mock.calls[0]
    expect(cmd).toBe('C:\\tools\\claude.exe')
    expect(args).toEqual(['auth', 'status'])
    expect(opts.shell).toBeUndefined()
  })

  it('off Windows a name ending in .cmd is still spawned directly', async () => {
    await readClaudeAccount('darwin', '/usr/local/bin/claude.cmd')
    const [cmd, args, opts] = h.spawn.mock.calls[0]
    expect(cmd).toBe('/usr/local/bin/claude.cmd')
    expect(args).toEqual(['auth', 'status'])
    expect(opts.shell).toBeUndefined()
  })
})
