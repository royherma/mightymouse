import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Session = { label: string; since: number; sessionId?: string; cwd?: string; origin?: { tmuxPane?: string; tmuxSocket?: string }; facts?: Record<string, string> }

const h = vi.hoisted(() => ({
  dir: '',
  live: [] as Session[],
  paneTail: '' as string | undefined,
  tailFrom: [] as unknown[]
}))

vi.mock('../http-listener', () => ({ liveAgentSessions: () => h.live, setAgentSessionTldr: () => undefined }))
vi.mock('../../picker-keys', () => ({
  capturePaneTail: async (origin: unknown) => {
    h.tailFrom.push(origin)
    return h.paneTail
  }
}))
vi.mock('../../session-transcript', () => ({
  claudeTranscriptPaths: (_home: string, _cwd: string, id: string) => [join(h.dir, `claude-${id}.jsonl`)],
  codexTranscriptPath: (_home: string, id: string) => join(h.dir, `codex-${id}.jsonl`),
  readSessionTranscript: () => []
}))
vi.mock('../../../ipc/agent-relay', () => ({ startCodeSession: async () => ({ ok: true, pane: '%50' }) }))
vi.mock('../../../voice-routing/agent-models', () => ({ listAgentModels: async () => [] }))

type Run = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>

const PARENT: Session = { label: 'parent', since: 0, sessionId: 'parent-1', cwd: '/repo/app', facts: { agent: 'claude' }, origin: { tmuxPane: '%10', tmuxSocket: 's' } }
const asParent = { sessionId: PARENT.sessionId, origin: PARENT.origin }
const HELPER_ORIGIN = { tmuxPane: '%50', tmuxSocket: 's' }

async function handlers(): Promise<{ delegate: Run; task: Run }> {
  vi.resetModules()
  const { DELEGATE_HANDLERS } = await import('../delegate-tools')
  return { delegate: DELEGATE_HANDLERS.delegate.run as unknown as Run, task: DELEGATE_HANDLERS.task.run as unknown as Run }
}

const text = (r: { content: Array<{ text: string }> }): string => r.content[0].text
const taskId = (r: { content: Array<{ text: string }> }): string => /task ([0-9a-f]{8})/.exec(text(r))![1]

async function finishedCodex(lastMessage: string): Promise<string> {
  const run = await handlers()
  const id = taskId(await run.delegate({ task: 'Review src/auth.ts', agent: 'codex', wait: 0, ...asParent }))
  await vi.waitFor(async () => expect(text(await run.task({ id, ...asParent }))).toContain('still working'))
  h.live.push({ label: 'helper', since: Date.now(), sessionId: 'child-codex', cwd: '/repo/app', facts: { agent: 'codex' }, origin: HELPER_ORIGIN })
  writeFileSync(
    join(h.dir, 'codex-child-codex.jsonl'),
    JSON.stringify({ timestamp: new Date(Date.now() + 1000).toISOString(), payload: { type: 'task_complete', last_agent_message: lastMessage } }) + '\n'
  )
  return text(await run.task({ id, ...asParent }))
}

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'mm-delegate-empty-'))
  h.live = [PARENT]
  h.paneTail = ''
  h.tailFrom = []
})

afterEach(() => {
  rmSync(h.dir, { recursive: true, force: true })
})

describe('a helper that finishes with no reply', () => {
  it('reports what its window shows, so a usage limit reads as one', async () => {
    h.paneTail = "■ You've hit your usage limit. Try again at 4:00 PM."
    const done = await finishedCodex('   ')
    expect(done).toMatch(/Its reply:\n\n■ You've hit your usage limit\. Try again at 4:00 PM\.$/)
    expect(h.tailFrom.at(-1)).toEqual(HELPER_ORIGIN)
  })

  it('a real reply is used as-is and the window is not read for it', async () => {
    h.paneTail = 'screen text'
    const done = await finishedCodex('Two bugs found.')
    expect(done).toMatch(/Its reply:\n\nTwo bugs found\.$/)
    expect(done).not.toContain('screen text')
  })

  it('still finishes when the window cannot be read', async () => {
    h.paneTail = undefined
    const done = await finishedCodex('')
    expect(done).toContain('Codex finished task')
  })
})
