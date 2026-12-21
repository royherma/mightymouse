import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Session = { label: string; since: number; sessionId?: string; cwd?: string; origin?: { tmuxPane?: string; tmuxSocket?: string }; facts?: Record<string, string> }

const h = vi.hoisted(() => ({
  dir: '',
  live: [] as Session[],
  start: { ok: true, pane: '%50' } as { ok: boolean; pane?: string; reason?: string }
}))

vi.mock('../http-listener', () => ({ liveAgentSessions: () => h.live, setAgentSessionTldr: () => undefined }))
vi.mock('../../picker-keys', () => ({ capturePaneTail: async () => '' }))
vi.mock('../../session-transcript', () => ({
  claudeTranscriptPaths: (_home: string, _cwd: string, id: string) => [join(h.dir, `claude-${id}.jsonl`)],
  codexTranscriptPath: (_home: string, id: string) => join(h.dir, `codex-${id}.jsonl`),
  readSessionTranscript: () => []
}))
vi.mock('../../../ipc/agent-relay', () => ({ startCodeSession: async () => h.start }))
vi.mock('../../../voice-routing/agent-models', () => ({ listAgentModels: async () => [] }))

type Run = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>

const PARENT: Session = { label: 'parent', since: 0, sessionId: 'parent-1', cwd: '/repo/app', facts: { agent: 'claude' }, origin: { tmuxPane: '%10', tmuxSocket: 's' } }

async function load() {
  vi.resetModules()
  const mod = await import('../delegate-tools')
  return { delegate: mod.DELEGATE_HANDLERS.delegate.run as unknown as Run, task: mod.DELEGATE_HANDLERS.task.run as unknown as Run, parentOfSession: mod.parentOfSession }
}

const taskIdOf = (r: { content: Array<{ text: string }> }): string => /task ([0-9a-f]{8})/.exec(r.content[0].text)![1]

async function handOff(run: Awaited<ReturnType<typeof load>>, caller: Record<string, unknown>): Promise<string> {
  const id = taskIdOf(await run.delegate({ task: 'Review src/auth.ts', agent: 'codex', wait: 0, ...caller }))
  await vi.waitFor(async () => expect((await run.task({ id, ...caller })).content[0].text).toContain('still working'))
  return id
}

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'mm-delegate-parent-'))
  h.live = [PARENT]
  h.start = { ok: true, pane: '%50' }
})

afterEach(() => {
  rmSync(h.dir, { recursive: true, force: true })
})

describe('parentOfSession links a helper session back to the agent that handed it the task', () => {
  it('finds the parent by the helper pane and names the task', async () => {
    const run = await load()
    const id = await handOff(run, { sessionId: PARENT.sessionId, origin: PARENT.origin })
    expect(run.parentOfSession({ sessionId: 'child-1', origin: { tmuxPane: '%50' }, since: Date.now() })).toEqual({
      parentSessionId: 'parent-1',
      parentPane: '%10',
      delegateTaskId: id
    })
  })

  it('keeps finding the helper by session id once the pane is gone', async () => {
    const run = await load()
    const id = await handOff(run, { sessionId: PARENT.sessionId, origin: PARENT.origin })
    run.parentOfSession({ sessionId: 'child-1', origin: { tmuxPane: '%50' }, since: Date.now() })
    expect(run.parentOfSession({ sessionId: 'child-1', origin: undefined, since: Date.now() })?.delegateTaskId).toBe(id)
  })

  it('does not claim an older session that happens to sit in the same pane', async () => {
    const run = await load()
    await handOff(run, { sessionId: PARENT.sessionId, origin: PARENT.origin })
    expect(run.parentOfSession({ sessionId: 'old', origin: { tmuxPane: '%50' }, since: Date.now() - 60_000 })).toBeUndefined()
  })

  it('returns nothing for a session in another pane', async () => {
    const run = await load()
    await handOff(run, { sessionId: PARENT.sessionId, origin: PARENT.origin })
    expect(run.parentOfSession({ sessionId: 'x', origin: { tmuxPane: '%77' }, since: Date.now() })).toBeUndefined()
  })

  it('fills in the parent session id from its pane when the caller only gave a pane', async () => {
    const run = await load()
    h.live = []
    await handOff(run, { origin: { tmuxPane: '%10', tmuxSocket: 's' }, cwd: '/repo/app' })
    h.live = [PARENT]
    expect(run.parentOfSession({ sessionId: 'child-1', origin: { tmuxPane: '%50' }, since: Date.now() })).toMatchObject({
      parentSessionId: 'parent-1',
      parentPane: '%10'
    })
  })
})
