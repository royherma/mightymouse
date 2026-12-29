import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, expect, it, vi } from 'vitest'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { sessionArchiveKey } from '../../../shared/session-archive'

const dir = mkdtempSync(join(tmpdir(), 'mm-session-archive-'))
const file = join(dir, 'archive.json')
vi.mock('../../store/paths', () => ({ PATHS: { AGENT_RELAY_SESSION_ARCHIVE: file } }))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

it('renaming the agent in pane %3 leaves ended agents that once used %3 alone', async () => {
  const ended = (id: string, stated: string): AgentRelaySessionInfo =>
    ({ label: 'proj', stated, agent: 'claude', sessionId: id, cwd: '/w/proj', since: 1, origin: { tmuxPane: '%3' } }) as AgentRelaySessionInfo
  const seed = [ended('s-1', 'Fix login'), ended('s-2', 'Fix signup')]
  writeFileSync(file, JSON.stringify(Object.fromEntries(seed.map((session) => [sessionArchiveKey(session), { archived: false, session, seenAt: Date.now() }]))))
  const store = await import('../session-archive')
  store.renameArchivedSession('%3', 'New live agent')
  expect([store.rememberedSession('s-1')?.stated, store.rememberedSession('s-2')?.stated]).toEqual(['Fix login', 'Fix signup'])
})
