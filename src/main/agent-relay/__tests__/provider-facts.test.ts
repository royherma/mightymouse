import { createHash } from 'crypto'
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'
import { BUSY_MAX_MS } from '../../../shared/relay-status'
import { cursorFacts } from '../cursor-transcript'
import { opencodeFacts } from '../opencode-transcript'

const roots: string[] = []
const newHome = (): string => {
  const h = mkdtempSync(join(tmpdir(), 'mm-provider-facts-'))
  roots.push(h)
  return h
}
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const CWD = '/Users/dev/shop'
const NOW = Date.now()
const SINCE = NOW - 120_000

type Msg = { at: number; info: Record<string, unknown> }
type Sess = { id: string; created?: number; title?: string; updated?: number; compacting?: number | null; parent?: string; dir?: string }

function opencodeHome(sessions: Sess[], messages: Record<string, Msg[]>): string {
  const home = newHome()
  const dir = join(home, '.local', 'share', 'opencode')
  mkdirSync(dir, { recursive: true })
  const db = new Database(join(dir, 'opencode.db'))
  db.exec(`create table session (id text, directory text, parent_id text, time_created integer, title text, time_updated integer, time_compacting integer);
    create table message (id text, session_id text, time_created integer, data text);
    create table part (id text, message_id text, session_id text, time_created integer, data text);`)
  for (const s of sessions) {
    db.prepare('insert into session values (?, ?, ?, ?, ?, ?, ?)').run(s.id, s.dir ?? CWD, s.parent ?? null, s.created ?? SINCE, s.title ?? null, s.updated ?? null, s.compacting ?? null)
  }
  for (const [sid, list] of Object.entries(messages)) {
    list.forEach((m, i) => db.prepare('insert into message values (?, ?, ?, ?)').run(`${sid}-m${i}`, sid, m.at, JSON.stringify(m.info)))
  }
  db.close()
  return home
}
const opencode = { cwd: CWD, since: SINCE, facts: { agent: 'OpenCode' } }

describe('opencodeFacts', () => {
  it('a recent user message means working, busy since that message', () => {
    const home = opencodeHome([{ id: 's', title: ' Cart page ', updated: NOW - 5_000 }], {
      s: [
        { at: NOW - 60_000, info: { role: 'assistant', modelID: 'old-model', time: { created: NOW - 60_000, completed: NOW - 50_000 } } },
        { at: NOW - 10_000, info: { role: 'user', time: { created: NOW - 10_000 } } }
      ]
    })
    expect(opencodeFacts(opencode, home)).toEqual({ title: 'Cart page', model: 'old-model', busySince: NOW - 10_000, lastActivityAt: NOW - 5_000 })
  })

  it('an assistant reply still streaming or stopped on tool calls is working', () => {
    const streaming = opencodeHome([{ id: 's' }], {
      s: [
        { at: NOW - 30_000, info: { role: 'user', time: { created: NOW - 30_000 } } },
        { at: NOW - 20_000, info: { role: 'assistant', modelID: 'gpt-6.2', time: { created: NOW - 20_000 } } }
      ]
    })
    expect(opencodeFacts(opencode, streaming)).toMatchObject({ model: 'gpt-6.2', busySince: NOW - 30_000, lastActivityAt: NOW - 20_000 })
    const toolCalls = opencodeHome([{ id: 's' }], {
      s: [{ at: NOW - 20_000, info: { role: 'assistant', finish: 'tool-calls', time: { created: NOW - 20_000, completed: NOW - 19_000 } } }]
    })
    expect(opencodeFacts(opencode, toolCalls)).toMatchObject({ busySince: NOW - 20_000 })
  })

  it('a finished or failed reply means the turn ended', () => {
    const done = opencodeHome([{ id: 's' }], {
      s: [{ at: NOW - 20_000, info: { role: 'assistant', finish: 'stop', time: { created: NOW - 20_000, completed: NOW - 15_000 } } }]
    })
    expect(opencodeFacts(opencode, done)).toEqual({ lastTurnEndedAt: NOW - 15_000 })
    const failed = opencodeHome([{ id: 's' }], {
      s: [{ at: NOW - 20_000, info: { role: 'assistant', error: { name: 'ProviderAuthError' }, time: { created: NOW - 20_000 } } }]
    })
    expect(opencodeFacts(opencode, failed)).toEqual({ lastTurnEndedAt: NOW - 20_000 })
  })

  it('a working turn quiet for longer than the busy limit counts as ended', () => {
    const old = NOW - BUSY_MAX_MS - 60_000
    const home = opencodeHome([{ id: 's', created: SINCE }], { s: [{ at: old, info: { role: 'user', time: { created: old } } }] })
    expect(opencodeFacts(opencode, home)).toEqual({ lastTurnEndedAt: old })
  })

  it('reports compacting only while it is recent', () => {
    const now = opencodeHome([{ id: 's', compacting: NOW - 3_000 }], {})
    expect(opencodeFacts(opencode, now)).toEqual({ compactingSince: NOW - 3_000 })
    const stale = opencodeHome([{ id: 's', compacting: NOW - BUSY_MAX_MS - 1 }], {})
    expect(opencodeFacts(opencode, stale)).toEqual({})
  })

  it('reads the top-level session in this folder closest to the agent start', () => {
    const home = opencodeHome(
      [
        { id: 'far', created: SINCE + 50_000, title: 'far' },
        { id: 'near', created: SINCE + 1_000, title: 'near' },
        { id: 'child', created: SINCE, title: 'child', parent: 'near' },
        { id: 'elsewhere', created: SINCE, title: 'elsewhere', dir: '/Users/dev/blog' }
      ],
      {}
    )
    expect(opencodeFacts(opencode, home)?.title).toBe('near')
  })

  it('not OpenCode, no folder, or no database: no facts', () => {
    const home = opencodeHome([{ id: 's', title: 'x' }], {})
    expect(opencodeFacts({ ...opencode, facts: { agent: 'Claude Code' } }, home)).toBeUndefined()
    expect(opencodeFacts({ ...opencode, cwd: undefined }, home)).toBeUndefined()
    expect(opencodeFacts(opencode, newHome())).toBeUndefined()
  })
})

const hexJson = (o: object): string => Buffer.from(JSON.stringify(o)).toString('hex')
function cursorHome(meta: Record<string, unknown>, messages: object[], mtime?: number): string {
  const home = newHome()
  const dir = join(home, '.cursor', 'chats', createHash('md5').update(CWD).digest('hex'), 'chat1')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'store.db')
  const db = new Database(path)
  db.exec('create table meta (key text, value text); create table blobs (id text, data blob);')
  const ids = messages.map((m, i) => {
    const id = createHash('sha256').update(`m:${i}`).digest()
    db.prepare('insert into blobs values (?, ?)').run(id.toString('hex'), Buffer.from(JSON.stringify(m)))
    return id
  })
  const root = Buffer.concat([Buffer.from([0x10, 0x05]), ...ids.map((id) => Buffer.concat([Buffer.from([0x0a, 0x20]), id]))])
  db.prepare('insert into blobs values (?, ?)').run('root', root)
  db.prepare('insert into meta values (?, ?)').run('0', hexJson({ latestRootBlobId: 'root', createdAt: SINCE + 1_000, ...meta }))
  db.close()
  if (mtime !== undefined) utimesSync(path, mtime / 1000, mtime / 1000)
  return home
}
const cursor = { cwd: CWD, since: SINCE, facts: { agent: 'Cursor' } }

describe('cursorFacts', () => {
  it('title and model come from the chat meta', () => {
    const home = cursorHome({ name: ' Fix cart ', lastUsedModel: 'gpt-6.2' }, [{ role: 'assistant', content: [{ type: 'text', text: 'done' }] }])
    expect(cursorFacts(cursor, home)).toMatchObject({ title: 'Fix cart', model: 'gpt-6.2' })
  })

  it('a just-written chat whose last message is the user, a tool result or a trailing tool call is working', () => {
    for (const last of [
      { role: 'user', content: 'add a cart' },
      { role: 'tool', content: [{ type: 'tool-result' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'running' }, { type: 'tool-call' }] }
    ]) {
      const facts = cursorFacts(cursor, cursorHome({}, [last, { role: 'system', content: 'ignored' }]))
      expect(facts?.busySince, JSON.stringify(last)).toBeGreaterThan(NOW - 60_000)
      expect(facts?.lastTurnEndedAt).toBeUndefined()
    }
  })

  it('an assistant answer that ends in text means the turn ended', () => {
    const facts = cursorFacts(cursor, cursorHome({}, [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }]))
    expect(facts?.busySince).toBeUndefined()
    expect(facts?.lastTurnEndedAt).toBeGreaterThan(NOW - 60_000)
  })

  it('a user message left untouched past the busy limit is not working', () => {
    const old = Math.floor((NOW - BUSY_MAX_MS - 60_000) / 1000) * 1000
    const facts = cursorFacts(cursor, cursorHome({}, [{ role: 'user', content: 'hi' }], old))
    expect(facts?.busySince).toBeUndefined()
    expect(facts?.lastTurnEndedAt).toBe(old)
  })

  it('not Cursor, or a chat started before the agent: no facts', () => {
    expect(cursorFacts({ ...cursor, facts: { agent: 'Codex' } }, cursorHome({}, [{ role: 'user', content: 'x' }]))).toBeUndefined()
    expect(cursorFacts(cursor, cursorHome({ createdAt: SINCE - 600_000 }, [{ role: 'user', content: 'x' }]))).toBeUndefined()
  })
})
