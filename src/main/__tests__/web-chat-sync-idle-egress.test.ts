import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MightySession } from '../../shared/types'

interface Query {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete'
  inIds?: string[]
  limit?: number
  payload?: unknown
}

const h = vi.hoisted(() => ({
  dir: '',
  calls: [] as Query[],
  page: [] as Array<Record<string, unknown>>,
  byId: new Map<string, Record<string, unknown>>(),
  sessions: new Map<string, unknown>()
}))

vi.mock('../store/paths', () => ({
  PATHS: {
    get WEB_CHATS_SYNCED() {
      return join(h.dir, 'synced.json')
    }
  }
}))
vi.mock('../store/prefs', () => ({ PREFS: { getIncognito: () => false } }))
vi.mock('../store/settings', () => ({ SETTINGS: { get: () => ({ webAccess: true }) } }))
vi.mock('../auth', () => ({ withTimeout: <T>(p: Promise<T>) => p }))
vi.mock('../mighty/broadcast', () => ({ broadcastMightyTurnAppended: () => {} }))
vi.mock('../store/mighty', () => ({
  onSessionsWritten: () => () => {},
  MIGHTY: {
    listSessions: () => [...h.sessions.values()].sort((a, b) => ((a as MightySession).updated < (b as MightySession).updated ? 1 : -1)),
    deleteSession: (id: string) => h.sessions.delete(id),
    putSession: (s: MightySession) => h.sessions.set(s.id, s),
    getProject: () => undefined,
    listProjects: () => []
  }
}))
vi.mock('../supabase', () => {
  const respond = (q: Query): { data: unknown; count?: number; error: null } => {
    if (q.op !== 'select') return { data: null, error: null }
    if (q.table === 'web_chat_conversations') {
      if (q.limit === 1) return { data: h.page.slice(0, 1), count: h.page.length, error: null }
      return { data: q.inIds ? q.inIds.flatMap((id) => (h.byId.has(id) ? [h.byId.get(id)] : [])) : h.page, error: null }
    }
    return { data: [], error: null }
  }
  const from = (table: string): unknown => {
    const q: Query = { table, op: 'select' }
    h.calls.push(q)
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(respond(q)).then(ok, bad)
    }
    for (const m of ['select', 'order', 'abortSignal', 'is', 'eq']) b[m] = () => b
    b.limit = (n: number) => ((q.limit = n), b)
    b.in = (_col: string, ids: string[]) => ((q.inIds = ids), b)
    b.insert = (p: unknown) => ((q.op = 'insert'), (q.payload = p), b)
    b.update = (p: unknown) => ((q.op = 'update'), (q.payload = p), b)
    b.delete = () => ((q.op = 'delete'), b)
    return b
  }
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: async () => {} }
  const client = {
    from,
    channel: () => channel,
    auth: {
      getSession: async () => ({ data: { session: { user: { id: USER } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
    }
  }
  return { getSupabase: () => client }
})

const USER = 'user-1'
const NEW_AT = '2026-12-10T00:00:00.000Z'

const uuid = (n: number): string => `11111111-1111-4111-a111-${String(n).padStart(12, '0')}`
const row = (id: string, updated: string): Record<string, unknown> => ({
  id, title: 't', project_id: null, created_at: updated, updated_at: updated, source: 'mac'
})

const { startWebChatSync, stopWebChatSync } = await import('../web-chat-sync')

const TICK = 5 * 60_000
const fullDownloads = (): number => h.calls.filter((q) => q.table === 'web_chat_conversations' && q.limit === 1000).length

beforeEach(() => {
  vi.useFakeTimers()
  h.dir = mkdtempSync(join(tmpdir(), 'mm-chat-sync-'))
  h.calls = []
  h.page = [row(uuid(1), NEW_AT)]
  h.byId = new Map()
  h.sessions = new Map([[uuid(1), { schema_version: 1, id: uuid(1), created: NEW_AT, updated: NEW_AT, title: 't', turns: [] }]])
})
afterEach(() => {
  stopWebChatSync()
  vi.useRealTimers()
  rmSync(h.dir, { recursive: true, force: true })
})

describe('chat sync while nothing changes', () => {
  it('downloads the full list once an hour, not every 5 minutes', async () => {
    startWebChatSync()
    await vi.advanceTimersByTimeAsync(TICK)
    const settled = fullDownloads()
    await vi.advanceTimersByTimeAsync(TICK * 12)
    expect(fullDownloads() - settled).toBe(1)
  })

  it('downloads the list on the next check after a chat is deleted on the web', async () => {
    startWebChatSync()
    await vi.advanceTimersByTimeAsync(TICK * 2)
    const before = fullDownloads()
    h.page = []
    await vi.advanceTimersByTimeAsync(TICK)
    expect(fullDownloads() - before).toBe(1)
  })
})
