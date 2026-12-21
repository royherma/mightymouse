import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it, vi } from 'vitest'

const proc = vi.hoisted(() => ({ args: new Map<number, string>() }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFileSync: (cmd: string, argv: string[]) => {
    const pid = Number(argv[argv.indexOf('-p') + 1])
    const out = cmd === 'ps' ? proc.args.get(pid) : undefined
    if (out === undefined) throw new Error(`no such process ${pid}`)
    return out
  }
}))

const { antigravityFacts } = await import('../antigravity-transcript')

const home = mkdtempSync(join(tmpdir(), 'mm-agy-times-'))
const cli = join(home, '.gemini', 'antigravity-cli')
mkdirSync(join(cli, 'conversations'), { recursive: true })
const summaries = new Database(join(cli, 'conversation_summaries.db'))
summaries.exec(
  'create table conversation_summaries (conversation_id text, title text, status text, not_fully_idle integer, killed integer, last_modified_time text, last_user_input_time text)'
)
afterAll(() => {
  summaries.close()
  rmSync(home, { recursive: true, force: true })
})

const RUNNING = 'CASCADE_RUN_STATUS_RUNNING'
const IDLE = 'CASCADE_RUN_STATUS_IDLE'
const MODIFIED = '2026-12-01T10:05:00Z'
const INPUT = '2026-12-01T10:00:00Z'

let seq = 0
function factsFor(row: {
  status: string
  modified: string | null
  input: string | null
}): ReturnType<typeof antigravityFacts> {
  const n = ++seq
  const id = `22222222-0000-4000-8000-${String(n).padStart(12, '0')}`
  summaries
    .prepare('insert into conversation_summaries values (?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'Fix the build', row.status, 0, 0, row.modified, row.input)
  const pid = 9100 + n
  proc.args.set(pid, '/opt/homebrew/bin/agy -i fix the build')
  return antigravityFacts(
    {
      cwd: '/Users/dev/app',
      since: Date.now() - 1000,
      sessionId: id,
      facts: { agent: 'Antigravity', agentPid: pid }
    },
    home
  )
}

describe('antigravityFacts: when a conversation last moved', () => {
  it('an idle conversation ended at its last change', () => {
    expect(factsFor({ status: IDLE, modified: MODIFIED, input: INPUT })).toMatchObject({
      lastTurnEndedAt: Date.parse(MODIFIED)
    })
  })

  it.each(['1970-01-01T00:00:00Z', '0001-01-01T00:00:00Z'])(
    'a zero time %j is no time, so the row does not sort as ended in 1970',
    (zero) => {
      const facts = factsFor({ status: IDLE, modified: zero, input: zero })
      expect(facts).toBeDefined()
      expect(facts).not.toHaveProperty('lastTurnEndedAt')
    }
  )

  it('a running conversation with a zero input time is busy since its last change', () => {
    const facts = factsFor({ status: RUNNING, modified: MODIFIED, input: '1970-01-01T00:00:00Z' })
    expect(facts).toMatchObject({
      busySince: Date.parse(MODIFIED),
      lastActivityAt: Date.parse(MODIFIED)
    })
  })

  it('a running conversation is busy since the user spoke and active at the later of the two', () => {
    const facts = factsFor({ status: RUNNING, modified: MODIFIED, input: INPUT })
    expect(facts).toMatchObject({
      busySince: Date.parse(INPUT),
      lastActivityAt: Date.parse(MODIFIED)
    })
    expect(facts).not.toHaveProperty('lastTurnEndedAt')
  })
})
