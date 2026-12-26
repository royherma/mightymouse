import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it, vi } from 'vitest'

const proc = vi.hoisted(() => ({ args: new Map<number, string>(), lsof: new Map<number, string>() }))
vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFileSync: (cmd: string, argv: string[]) => {
    const pid = Number(argv[argv.indexOf('-p') + 1])
    const out = cmd === 'ps' ? proc.args.get(pid) : cmd === 'lsof' ? proc.lsof.get(pid) : undefined
    if (out === undefined) throw new Error(`no such process ${pid}`)
    return out
  }
}))

const { readAntigravityTranscript, antigravityFacts } = await import('../antigravity-transcript')

const home = mkdtempSync(join(tmpdir(), 'mm-agy-facts-'))
const cli = join(home, '.gemini', 'antigravity-cli')
const convDir = join(cli, 'conversations')
const logDir = join(cli, 'log')
mkdirSync(convDir, { recursive: true })
mkdirSync(logDir, { recursive: true })
afterAll(() => rmSync(home, { recursive: true, force: true }))

const varint = (n: number): Buffer => {
  const out: number[] = []
  while (n > 127) {
    out.push((n & 127) | 128)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return Buffer.from(out)
}
const bytes = (f: number, v: Buffer | string): Buffer => {
  const b = Buffer.isBuffer(v) ? v : Buffer.from(v)
  return Buffer.concat([varint((f << 3) | 2), varint(b.length), b])
}
const num = (f: number, n: number): Buffer => Buffer.concat([varint(f << 3), varint(n)])
const stamp = (seconds: number): Buffer => bytes(5, bytes(1, num(1, seconds)))
const userStep = (text: string, seconds: number): Buffer => Buffer.concat([stamp(seconds), bytes(19, bytes(2, text))])

const CWD = '/Users/dev/app'
let seq = 0
const conversation = (prompt: string, id = `11111111-0000-4000-8000-${String(++seq).padStart(12, '0')}`): string => {
  const db = new Database(join(convDir, `${id}.db`))
  db.exec('create table steps (idx integer, step_type integer, step_payload blob)')
  const put = db.prepare('insert into steps values (?, ?, ?)')
  put.run(0, 1, bytes(1, `file://${CWD}`))
  put.run(1, 14, userStep(prompt, 1_800_000_000))
  db.close()
  return id
}
const waitMs = (ms: number): void => {
  const until = Date.now() + ms
  while (Date.now() < until);
}
const summaries = new Database(join(cli, 'conversation_summaries.db'))
summaries.exec('create table conversation_summaries (conversation_id text, title text)')
const titled = (id: string, title: string): void => {
  summaries.prepare('insert into conversation_summaries values (?, ?)').run(id, title)
}
afterAll(() => summaries.close())

const log = (pid: number, body: string): string => {
  const path = join(logDir, `cli-${pid}.log`)
  writeFileSync(path, `started process with pid ${pid}\n${body}`)
  return path
}
const session = (pid: number, extra: object = {}) => ({ cwd: CWD, since: Date.now() - 1000, facts: { agent: 'Antigravity', agentPid: pid }, ...extra })
const texts = (turns: { text: string }[] | undefined): string[] => (turns ?? []).map((t) => t.text)

describe('readAntigravityTranscript: which conversation a session is', () => {
  it('a resumed agent reads the conversation its log says it is resuming, not the newest one in the folder', () => {
    const resumed = conversation('fix the login bug')
    waitMs(25)
    conversation('something newer')
    proc.args.set(7001, `/opt/homebrew/bin/agy --conversation ${resumed}`)
    proc.lsof.set(7001, `p7001\nn${log(7001, `Resuming conversation ${resumed}\n`)}\n`)
    expect(texts(readAntigravityTranscript(session(7001), home))).toEqual(['fix the login bug'])
  })

  it('an ended session that carries its conversation id still reads it after the process is gone', () => {
    const id = conversation('ship the release')
    expect(texts(readAntigravityTranscript(session(7002, { sessionId: id }), home))).toEqual(['ship the release'])
  })

  it('a placeholder agy-<pid> id is not taken as a conversation id', () => {
    conversation('pasted placeholder', 'agy-7003')
    expect(readAntigravityTranscript(session(7003, { sessionId: 'agy-7003' }), home)).toBeUndefined()
  })
})

describe('antigravityFacts: the title and model a row shows', () => {
  it('reads the title of its own conversation, trimmed, and the last model the log picked', () => {
    const id = conversation('fix the login bug')
    titled(id, '  Fix the login bug  ')
    proc.args.set(8001, '/opt/homebrew/bin/agy -i fix the login bug')
    proc.lsof.set(
      8001,
      `p8001\nn${log(8001, 'Propagating selected model override to backend: label="Gemini 3 Pro"\nwork\nPropagating selected model override to backend: label="Gemini 3 Flash"\n')}\n`
    )
    expect(antigravityFacts(session(8001, { sessionId: id }), home)).toEqual({ title: 'Fix the login bug', model: 'Gemini 3 Flash' })
  })

  it('finds the conversation from --conversation when the session has no id yet', () => {
    const id = conversation('write docs')
    titled(id, 'Write the docs')
    proc.args.set(8002, `/opt/homebrew/bin/agy --conversation ${id}`)
    expect(antigravityFacts(session(8002, { sessionId: 'agy-8002' }), home)).toEqual({ title: 'Write the docs', model: undefined })
  })

  it('a blank title is no title', () => {
    const id = conversation('blank')
    titled(id, '   ')
    proc.args.set(8003, '/opt/homebrew/bin/agy -i blank')
    expect(antigravityFacts(session(8003, { sessionId: id }), home)?.title).toBeUndefined()
  })

  it('ignores a log that belongs to another pid', () => {
    proc.args.set(8004, '/opt/homebrew/bin/agy -i x')
    const other = join(logDir, 'cli-shared.log')
    writeFileSync(other, 'started process with pid 9999\nPropagating selected model override to backend: label="Gemini 3 Pro"\n')
    proc.lsof.set(8004, `p8004\nn${other}\n`)
    expect(antigravityFacts(session(8004), home)?.model).toBeUndefined()
  })

  it('is nothing for an agent that is not Antigravity', () => {
    proc.args.set(8005, '/opt/homebrew/bin/agy -i x')
    expect(antigravityFacts({ ...session(8005), facts: { agent: 'claude', agentPid: 8005 } }, home)).toBeUndefined()
  })

  it('still resolves the title from the open conversation db when launched with a screenshot attachment', () => {
    const id = conversation('Disable specialist feature')
    titled(id, 'Disable specialist feature')
    proc.args.set(8006, '/opt/homebrew/bin/agy -i /Users/u/.cache/clipaste/shot-sha256-abc.png\nDisable specialist feature')
    proc.lsof.set(8006, `p8006\nn${join(home, '.gemini', 'antigravity-cli', 'conversations', `${id}.db-shm`)}\n`)
    expect(antigravityFacts(session(8006, { sessionId: 'agy-8006' }), home)).toEqual({
      title: 'Disable specialist feature',
      model: undefined
    })
  })
})
