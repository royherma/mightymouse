import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (err: Error | null, stdout: string, stderr: string) => void

const h = vi.hoisted(() => ({ home: '', calls: [] as string[][] }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => h.home }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (_cmd: string, args: string[], _opts: unknown, cb: Cb) => {
    h.calls.push(args)
    cb(null, args[0] === 'new-session' ? '%42\n' : '', '')
  }
}))
vi.mock('../../platform', () => ({ isAgentMarkerEnv: () => false, resolveBinary: (name: string) => `/bin/${name}` }))
vi.mock('../../agent-relay/origin-resolver', () => ({ cmuxPath: () => null }))
vi.mock('../agent-sinks', () => ({ projectIdentityPhrase: () => '' }))

const { startNewAgent } = await import('../new-agent-sink')

const sink = { kind: 'new-agent', id: 'new-agent:x', label: 'x', project: 'My App', cwd: '/tmp', hostBundleId: '' } as unknown as Parameters<typeof startNewAgent>[0]
const SKIPS_PERMISSION = /^(--dangerously.*|--force|--yolo)$/

async function started(harness: Parameters<typeof startNewAgent>[2], opts: Parameters<typeof startNewAgent>[3]): Promise<string[]> {
  h.calls = []
  await startNewAgent(sink, 'fix it', harness, { reveal: false, ...opts })
  const args = h.calls.find((a) => a[0] === 'new-session') ?? []
  return args.slice(args.indexOf('#{pane_id}') + 1)
}

beforeEach(() => {
  h.home = mkdtempSync(join(tmpdir(), 'mm-full-access-'))
})
afterEach(() => rmSync(h.home, { recursive: true, force: true }))

describe('an agent skips permission prompts only when the user turned full access on', () => {
  it.each(['claude', 'codex', 'antigravity', 'cursor'] as const)('%s asks by default and when full access is off', async (harness) => {
    const command = await started(harness, {})
    expect(command.length).toBeGreaterThan(0)
    expect(command.filter((a) => SKIPS_PERMISSION.test(a))).toEqual([])
    expect((await started(harness, { fullAccess: false })).filter((a) => SKIPS_PERMISSION.test(a))).toEqual([])
  })

  it.each([
    ['claude', '--dangerously-skip-permissions'],
    ['codex', '--dangerously-bypass-approvals-and-sandbox'],
    ['antigravity', '--dangerously-skip-permissions'],
    ['cursor', '--force']
  ] as const)('%s with full access on gets %s', async (harness, flag) => {
    expect(await started(harness, { fullAccess: true })).toContain(flag)
  })

  it.each(['claude', 'codex', 'antigravity', 'cursor'] as const)('%s in plan mode stays read-only even with full access on', async (harness) => {
    const command = await started(harness, { fullAccess: true, plan: true })
    expect(command.filter((a) => SKIPS_PERMISSION.test(a))).toEqual([])
  })
})
