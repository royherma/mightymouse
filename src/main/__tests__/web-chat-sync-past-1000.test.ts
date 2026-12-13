import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MightySession } from '../../shared/types'

interface Query {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete'
  inIds?: string[]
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
    getProject: () => undefined
  }
}))
vi.mock('../supabase', () => {
  const respond = (q: Query): { data: unknown; error: null } => {
    if (q.op !== 'select') return { data: null, error: null }
    if (q.table === 'web_chat_conversations') {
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
    for (const m of ['select', 'order', 'limit', 'abortSignal', 'is', 'eq']) b[m] = () => b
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
const OLD_CHAT = '00000000-0000-4000-a000-000000000001'
const OLD_AT = '2026-11-01T00:00:00.000Z'
const NEW_AT = '2026-12-10T00:00:00.000Z'

const uuid = (n: number): string => `11111111-1111-4111-a111-${String(n).padStart(12, '0')}`
const row = (id: string, updated: string): Record<string, unknown> => ({
  id, title: 't', project_id: null, created_at: updated, updated_at: updated, source: 'mac'
})

const { startWebChatSync, stopWebChatSync } = await import('../web-chat-sync')

function seedThousandNewerChats(): void {
  for (let i = 0; i < 1000; i++) {
    h.page.push(row(uuid(i), NEW_AT))
    h.sessions.set(uuid(i), { schema_version: 1, id: uuid(i), created: NEW_AT, updated: NEW_AT, title: 't', turns: [] })
  }
  h.sessions.set(OLD_CHAT, {
    schema_version: 1, id: OLD_CHAT, created: OLD_AT, updated: OLD_AT, title: 'old chat',
    turns: [{ q: 'hi', a: 'hello', ts: OLD_AT }]
  })
  writeFileSync(join(h.dir, 'synced.json'), JSON.stringify({ [USER]: [OLD_CHAT] }))
}

async function syncOnce(): Promise<void> {
  startWebChatSync()
  await vi.waitFor(() => {
    const synced = JSON.parse(readFileSync(join(h.dir, 'synced.json'), 'utf-8'))[USER] as string[]
    expect(synced.length).toBeGreaterThan(1)
  })
}

const conversationWrites = (): Query[] =>
  h.calls.filter((q) => q.table === 'web_chat_conversations' && q.op !== 'select')

beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'mm-chat-sync-'))
  h.calls = []
  h.page = []
  h.byId = new Map()
  h.sessions = new Map()
})
afterEach(() => {
  stopWebChatSync()
  rmSync(h.dir, { recursive: true, force: true })
})

describe('chat sync with more than 1,000 chats in the cloud', () => {
  it('an older synced chat outside the first 1,000 is looked up by id and not uploaded again', async () => {
    seedThousandNewerChats()
    h.byId.set(OLD_CHAT, row(OLD_CHAT, OLD_AT))

    await syncOnce()

    expect(h.calls.some((q) => q.table === 'web_chat_conversations' && q.inIds?.includes(OLD_CHAT))).toBe(true)
    expect(conversationWrites()).toEqual([])
    expect(h.sessions.has(OLD_CHAT)).toBe(true)
  })
})
