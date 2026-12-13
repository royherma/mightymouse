import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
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
const { rescanCodexThreads } = await import('../../agent-relay/codex-threads')

const sink = { kind: 'new-agent', id: 'new-agent:x', label: 'x', project: 'My App', cwd: '/tmp', hostBundleId: '' } as unknown as Parameters<typeof startNewAgent>[0]
const APP_THREAD = '019b0000-0000-7000-8000-00000000a001'
const CLI_THREAD = '019b0000-0000-7000-8000-00000000c001'

function writeRollout(id: string, source: string): void {
  const d = new Date()
  const dir = join(h.home, '.codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
  mkdirSync(dir, { recursive: true })
  const meta = { timestamp: d.toISOString(), type: 'session_meta', payload: { id, thread_source: 'user', source, cwd: '/tmp' } }
  writeFileSync(join(dir, `rollout-${d.toISOString().slice(0, 19).replace(/:/g, '-')}-${id}.jsonl`), JSON.stringify(meta) + '\n')
}

async function resumed(id: string): Promise<string[]> {
  h.calls = []
  await startNewAgent(sink, 'keep going', 'codex', { reveal: false, resume: id })
  const args = h.calls.find((a) => a[0] === 'new-session') ?? []
  const command = args.slice(args.indexOf('#{pane_id}') + 1)
  const at = command.indexOf(id)
  return at > 0 ? command.slice(at - 1, at + 1) : []
}

beforeEach(() => {
  h.home = mkdtempSync(join(tmpdir(), 'mm-codex-resume-'))
})
afterEach(() => rmSync(h.home, { recursive: true, force: true }))

describe('continuing a Codex chat in a new terminal pane', () => {
  it('a chat open in the ChatGPT app is forked, because the app locks it', async () => {
    writeRollout(APP_THREAD, 'vscode')
    rescanCodexThreads(h.home)
    expect(await resumed(APP_THREAD)).toEqual(['fork', APP_THREAD])
  })

  it('a chat started in a terminal is resumed in place', async () => {
    writeRollout(CLI_THREAD, 'cli')
    rescanCodexThreads(h.home)
    expect(await resumed(CLI_THREAD)).toEqual(['resume', CLI_THREAD])
  })

  it('a chat id we have never read from disk is resumed', async () => {
    expect(await resumed('019b0000-0000-7000-8000-00000000ffff')).toEqual(['resume', '019b0000-0000-7000-8000-00000000ffff'])
  })
})
