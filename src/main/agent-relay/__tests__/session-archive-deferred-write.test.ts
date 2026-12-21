import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { AgentRelaySessionInfo } from '../../../shared/types'

const dir = mkdtempSync(join(tmpdir(), 'mm-session-archive-defer-'))
const file = join(dir, 'archive.json')
vi.mock('../../store/paths', () => ({ PATHS: { AGENT_RELAY_SESSION_ARCHIVE: file } }))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const HOUR = 60 * 60 * 1000
const named = (id: string, stated: string): AgentRelaySessionInfo =>
  ({ label: `proj - ${id}`, stated, agent: 'claude', sessionId: id, cwd: '/w/proj', since: Date.now() - HOUR }) as AgentRelaySessionInfo

async function freshStore() {
  writeFileSync(file, '{}')
  vi.resetModules()
  return import('../session-archive')
}

type Saved = Record<string, { archived: boolean; pinned?: boolean; session: { sessionId: string } }>
const saved = (): Saved => JSON.parse(readFileSync(file, 'utf8')) as Saved
const savedIds = (): string[] => Object.values(saved()).map((e) => e.session.sessionId).sort()

describe('the session archive writes to disk later, and loses nothing', () => {
  it('a flush writes every change made since the last write', async () => {
    const store = await freshStore()
    store.withRememberedSessions([named('a', 'First')])
    store.withRememberedSessions([named('a', 'First'), named('b', 'Second')])
    await store.flushSessionArchive()
    expect(savedIds()).toEqual(['a', 'b'])
  })

  it('a change made while a write is in flight still reaches disk', async () => {
    const store = await freshStore()
    store.withRememberedSessions([named('a', 'First')])
    const first = store.flushSessionArchive()
    store.withRememberedSessions([named('a', 'First'), named('late', 'Late')])
    await store.flushSessionArchive()
    expect(savedIds()).toEqual(['a', 'late'])
    await first
  })

  it('archiving a session survives a flush on quit', async () => {
    const store = await freshStore()
    const s = named('done', 'Finished work')
    store.withRememberedSessions([s])
    store.markSession(s, { archived: true })
    await store.flushSessionArchive()
    const entry = Object.values(saved()).find((e) => e.session.sessionId === 'done')
    expect(entry?.archived).toBe(true)
  })

  it('leaves no temp file behind', async () => {
    const store = await freshStore()
    store.withRememberedSessions([named('a', 'First')])
    await store.flushSessionArchive()
    expect(existsSync(`${file}.tmp`)).toBe(false)
  })

  it('a flush with nothing pending is a no-op that resolves', async () => {
    const store = await freshStore()
    await expect(store.flushSessionArchive()).resolves.toBeUndefined()
    expect(saved()).toEqual({})
  })
})
