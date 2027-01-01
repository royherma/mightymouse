import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentSink } from '../agent-sinks'

const H = vi.hoisted(() => ({ home: '' }))
vi.mock('os', async (orig) => ({ ...(await orig<typeof import('os')>()), homedir: () => H.home }))
vi.mock('child_process', () => ({ execFile: (_bin: string, _args: string[], _opts: unknown, done: (e: null, out: string) => void) => done(null, '') }))

let findPageOwner: typeof import('../page-owner').findPageOwner

const agent = (id: string): AgentSink => ({ id, session: { sessionId: id, cwd: `/work/${id}`, since: 1 } }) as never

function write(path: string, rows: object[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join('\n'))
}

const claude = (id: string, rows: object[]): void => write(join(H.home, '.claude', 'projects', `-work-${id}`, `${id}.jsonl`), rows)
const agy = (id: string, rows: object[]): void =>
  write(join(H.home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), rows)

beforeAll(async () => {
  H.home = mkdtempSync(join(tmpdir(), 'mm-owner-'))
  claude('early', [{ type: 'assistant', timestamp: '2026-12-14T01:00:00Z', message: 'open http://tools.localhost:4800/queue' }])
  agy('late', [{ source: 'MODEL', created_at: '2026-12-14T02:00:00Z', content: 'Serving on http://Tools.localhost:4800/queue now' }])
  claude('reader', [{ type: 'user', timestamp: '2026-12-14T03:00:00Z', message: 'look at http://tools.localhost:4800/queue' }])
  claude('other', [{ type: 'assistant', timestamp: '2026-12-14T04:00:00Z', message: 'http://localhost:48001/ and https://acme.dev.evil.com and https://github.com/me/x' }])
  write(join(H.home, '.claude-work', 'projects', '-work-second', 'second.jsonl'), [
    { type: 'assistant', timestamp: '2026-12-14T05:00:00Z', message: 'open http://second.localhost:4900/' }
  ])
  ;({ findPageOwner } = await import('../page-owner'))
})

const owner = async (url: string, ids: string[], title = ''): Promise<string | undefined> => (await findPageOwner(url, ids.map(agent), title))?.sinkId

describe('which agent the page on screen belongs to', () => {
  it('the agent that named it last, whichever tool it runs in, and never one that was only told about it', async () => {
    expect(await owner('http://tools.localhost:4800/queue', ['early', 'late', 'reader'])).toBe('late')
    expect(await owner('http://localhost:4800/queue', ['early', 'reader'])).toBe('early')
  })

  it('an agent on a second Claude login owns the page it opened', async () => {
    expect(await owner('http://second.localhost:4900/', ['early', 'second'])).toBe('second')
  })

  it('a longer port, a longer domain or a shared site is not the same page', async () => {
    expect(await owner('http://localhost:4800/', ['other'])).toBeUndefined()
    expect(await owner('https://acme.dev/', ['other'])).toBeUndefined()
    expect(await owner('https://github.com/you/y', ['other'])).toBeUndefined()
    expect(await owner('https://github.com/me/x', ['other'])).toBe('other')
  })

  it('a tab with no address and only everyday words in its title belongs to nobody', async () => {
    expect(await owner('', ['early', 'late', 'other'], 'New Tab')).toBeUndefined()
    expect(await owner('', ['early', 'late', 'other'], '')).toBeUndefined()
  })
})
