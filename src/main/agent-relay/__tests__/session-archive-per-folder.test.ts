import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { sessionArchiveKey } from '../../../shared/session-archive'

const dir = mkdtempSync(join(tmpdir(), 'mm-session-archive-shelf-'))
const file = join(dir, 'archive.json')
vi.mock('../../store/paths', () => ({ PATHS: { AGENT_RELAY_SESSION_ARCHIVE: file } }))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const MIN = 60 * 1000
const ended = (id: string, cwd: string, agent: string): AgentRelaySessionInfo =>
  ({ label: `${cwd} - ${id}`, stated: `Task ${id}`, agent, sessionId: id, cwd, since: Date.now() - 60 * MIN }) as AgentRelaySessionInfo

async function shownIds(seed: Array<{ session: AgentRelaySessionInfo; ageMin: number }>): Promise<string[]> {
  const now = Date.now()
  const entries = Object.fromEntries(
    seed.map(({ session, ageMin }) => [sessionArchiveKey(session), { archived: false, session, seenAt: now - ageMin * MIN }])
  )
  writeFileSync(file, JSON.stringify(entries))
  vi.resetModules()
  const store = await import('../session-archive')
  return store.withRememberedSessions([]).sessions.map((s) => s.sessionId ?? '')
}

const range = (n: number, make: (i: number) => { session: AgentRelaySessionInfo; ageMin: number }) =>
  Array.from({ length: n }, (_, i) => make(i))

describe('ended agents shown per folder and agent', () => {
  it('a quiet folder keeps its newest 10 even when a busy folder fills the overall 80', async () => {
    const busy = range(90, (i) => ({ session: ended(`busy-${i}`, '/w/busy', 'claude'), ageMin: i }))
    const quiet = range(12, (i) => ({ session: ended(`quiet-${i}`, '/w/quiet', 'claude'), ageMin: 1000 + i }))
    const ids = await shownIds([...busy, ...quiet])
    expect(ids.filter((id) => id.startsWith('busy-'))).toHaveLength(80)
    expect(ids.filter((id) => id.startsWith('quiet-')).sort()).toEqual(range(10, (i) => i).map((i) => `quiet-${i}`).sort())
  })

  it('each agent in a folder gets its own 10, and claude-code counts as claude', async () => {
    const busy = range(80, (i) => ({ session: ended(`busy-${i}`, '/w/busy', 'claude'), ageMin: i }))
    const claude = range(6, (i) => ({ session: ended(`cl-${i}`, '/w/quiet', 'claude'), ageMin: 1000 + i }))
    const claudeCode = range(6, (i) => ({ session: ended(`cc-${i}`, '/w/quiet', 'claude-code'), ageMin: 1010 + i }))
    const codex = range(3, (i) => ({ session: ended(`cx-${i}`, '/w/quiet', 'codex'), ageMin: 1020 + i }))
    const ids = await shownIds([...busy, ...claude, ...claudeCode, ...codex])
    expect(ids.filter((id) => id.startsWith('cl-'))).toHaveLength(6)
    expect(ids.filter((id) => id.startsWith('cc-')).sort()).toEqual(['cc-0', 'cc-1', 'cc-2', 'cc-3'])
    expect(ids.filter((id) => id.startsWith('cx-'))).toHaveLength(3)
  })
})
