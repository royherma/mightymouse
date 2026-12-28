import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentChecklist, AgentTranscriptTurn } from '../../../shared/types'

const h = vi.hoisted(() => ({
  turns: [] as unknown[],
  touched: { edits: {}, reads: {} } as { edits: Record<string, number>; reads: Record<string, number> },
  touchedFails: false,
  checklist: undefined as unknown
}))

vi.mock('../../platform', () => ({ resolveBinary: () => 'git' }))
vi.mock('../session-control', () => ({ resolveSessionRef: () => undefined }))
vi.mock('../session-checklist', () => ({ readSessionChecklist: () => h.checklist }))
vi.mock('../session-transcript', () => ({
  readSessionTranscript: () => h.turns,
  readSessionTouched: async () => {
    if (h.touchedFails) throw new Error('unreadable')
    return { ...h.touched, deploys: [], asked: {} }
  }
}))

import { buildSessionHandoff } from '../session-handoff'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'mm-handoff-test-')))
const realTmp = process.env.TMPDIR
afterAll(() => {
  if (realTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = realTmp
  rmSync(root, { recursive: true, force: true })
})

const turn = (role: AgentTranscriptTurn['role'], text: string, files?: string[]): AgentTranscriptTurn =>
  ({ role, text, files }) as AgentTranscriptTurn

let n = 0
beforeEach(() => {
  process.env.TMPDIR = join(root, `tmp-${++n}`)
  mkdirSync(process.env.TMPDIR)
  h.turns = []
  h.touched = { edits: {}, reads: {} }
  h.touchedFails = false
  h.checklist = undefined
})

const session = { sessionId: 's1', cwd: '/repo/app', label: 'app/dev', agent: 'codex' }

function repo(name: string): string {
  const cwd = join(root, name)
  mkdirSync(cwd)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  const git = (...args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env })
  }
  git('init', '-q', '-b', 'main')
  writeFileSync(join(cwd, 'login.ts'), 'one')
  git('add', '.')
  git('commit', '-q', '-m', 'add login page')
  writeFileSync(join(cwd, 'login.ts'), 'two')
  return cwd
}

describe('handing a conversation to another agent', () => {
  it('the new agent gets a file with the conversation, checklist and files touched', async () => {
    h.turns = [turn('you', 'Fix the login bug', ['shot.png']), turn('agent', 'Found it in auth.ts')]
    h.checklist = {
      goal: 'Login works',
      items: [
        { label: 'Find it', status: 'completed' },
        { label: 'Fix it', status: 'in_progress' },
        { label: 'Pick a colour', status: 'pending', waiting: true }
      ]
    } as unknown as AgentChecklist
    h.touched = { edits: { 'auth.ts': 2 }, reads: { 'auth.ts': 1, 'README.md': 1 } }

    const draft = await buildSessionHandoff({ ...session, tldr: 'Login bug' })
    expect(draft).toMatchObject({ cwd: '/repo/app', project: 'app', title: 'Login bug' })
    expect(draft?.prompt).toContain('attached handoff file')

    const doc = readFileSync(draft!.handoffFile!, 'utf8')
    expect(doc).toContain('User:\nFix the login bug\n[Attached: shot.png]')
    expect(doc).toContain('Previous agent:\nFound it in auth.ts')
    expect(doc).toContain('Goal: Login works\n- [x] Find it\n- [>] Fix it\n- [ ] Pick a colour (waiting on user)')
    expect(doc).toContain('Edited: auth.ts\nRead: README.md')
  })

  it('long tool output is cut, what people said is not', async () => {
    const long = 'x'.repeat(5_000)
    h.turns = [turn('you', long), turn('tool', 'y'.repeat(5_000)), turn('tool', '')]
    const doc = readFileSync((await buildSessionHandoff(session))!.handoffFile!, 'utf8')
    expect(doc).toContain(long)
    expect(doc.match(/y+/g)?.some((run) => run.length > 240)).toBe(false)
    expect(doc.match(/\[Tools/g)).toHaveLength(1)
  })

  it('no folder means no handoff', async () => {
    expect(await buildSessionHandoff({ ...session, cwd: '  ' })).toBeNull()
    expect(await buildSessionHandoff({ label: 'x' })).toBeNull()
  })

  it('unreadable file history still hands over the conversation', async () => {
    h.touchedFails = true
    h.turns = [turn('you', 'Keep going')]
    const doc = readFileSync((await buildSessionHandoff(session))!.handoffFile!, 'utf8')
    expect(doc).toContain('Keep going')
  })

  it('when the file cannot be saved the conversation goes in the message, newest part kept', async () => {
    process.env.TMPDIR = join(root, 'not-a-folder')
    writeFileSync(process.env.TMPDIR, '')
    h.turns = [turn('you', 'z'.repeat(30_000)), turn('agent', 'the last thing said')]
    const draft = await buildSessionHandoff(session)
    expect(draft?.handoffFile).toBeUndefined()
    expect(draft?.prompt).toContain('the last thing said')
    expect(draft!.prompt.length).toBeLessThan(21_000)
  })

  it('a title with slashes or no plain letters still makes a file inside the handoff folder', async () => {
    for (const title of ['../../etc/passwd', '日本語']) {
      const file = (await buildSessionHandoff({ ...session, tldr: title }))!.handoffFile!
      expect(file.startsWith(join(process.env.TMPDIR!, 'mm-handoffs', 'handoff-'))).toBe(true)
      expect(existsSync(file)).toBe(true)
    }
  })

  it('git state comes from the folder, and unpushed commits are not called uncommitted changes', async () => {
    const doc = readFileSync((await buildSessionHandoff({ ...session, cwd: repo('dirty') }))!.handoffFile!, 'utf8')
    expect(doc).toContain('Branch: main')
    expect(doc).toContain('Unpushed commits (1, latest first): add login page')
    const line = doc.split('\n').find((l) => l.startsWith('Uncommitted changes'))
    expect(line).toContain('1 file')
    expect(line).not.toContain('add login page')
  })

  it('a file edited past the 30 shown is not listed as only read', async () => {
    h.touched = { edits: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`f${i}.ts`, 1])), reads: { 'f30.ts': 1 } }
    const doc = readFileSync((await buildSessionHandoff(session))!.handoffFile!, 'utf8')
    expect(doc).not.toContain('Read: f30.ts')
  })
})
