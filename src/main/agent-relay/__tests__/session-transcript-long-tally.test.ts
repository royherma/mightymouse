import { describe, it, expect } from 'vitest'
import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  readSessionTools,
  readSessionTouched,
  readSessionTranscript,
  readSessionTranscriptHeader,
  readSessionUsage
} from '../session-transcript'

const id = 'abfc7e33-c7b4-402d-ac6c-dfc31f7c5e75'
const AT = '2026-12-18T10:00:00.000Z'
const PAST_TAIL_WINDOW = 8.5 * 1024 * 1024

const user = (text: string): object => ({ type: 'user', timestamp: AT, message: { role: 'user', content: text } })
const reply = (msgId: string, text: string): object => ({
  type: 'assistant',
  timestamp: AT,
  message: { id: msgId, role: 'assistant', content: [{ type: 'text', text }] }
})
const tool = (msgId: string, name: string, input: object, output: number): object => ({
  type: 'assistant',
  timestamp: AT,
  message: {
    id: msgId,
    role: 'assistant',
    content: [{ type: 'tool_use', name, input }],
    usage: { output_tokens: output, input_tokens: 1 }
  }
})

function filler(bytes: number): string {
  const line = JSON.stringify(user(`padding ${'x'.repeat(1000)}`))
  return `${line}\n`.repeat(Math.ceil(bytes / (line.length + 1)))
}

function claudeSession(head: object[], tail: object[]): { root: string; file: string } {
  const root = mkdtempSync(join(tmpdir(), 'mm-long-tx-'))
  const dir = join(root, '.claude', 'projects', '-cwd')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.jsonl`)
  const lines = (rows: object[]): string => rows.map((r) => `${JSON.stringify(r)}\n`).join('')
  writeFileSync(file, lines(head) + filler(PAST_TAIL_WINDOW) + lines(tail))
  return { root, file }
}

const session = { cwd: '/cwd', sessionId: id }

describe('a transcript too long to read whole', () => {
  const head = [
    user('first question'),
    tool('m1', 'Bash', { command: 'ls' }, 100),
    tool('m2', 'Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }, 10)
  ]
  const tail = [tool('m3', 'Bash', { command: 'pwd' }, 5), reply('m4', 'all done')]

  it('still counts tool calls made before the tail window', async () => {
    const { root } = claudeSession(head, tail)
    const tools = await readSessionTools(session, root)
    expect(tools.find((t) => t.name === 'Bash')?.calls).toBe(2)
    expect(tools.find((t) => t.name === 'Edit')?.calls).toBe(1)
  })

  it('adds Claude output tokens from the head to the tail', async () => {
    const { root } = claudeSession(head, tail)
    expect((await readSessionUsage(session, root))?.output).toBe(115)
  })

  it('remembers files edited before the tail window', async () => {
    const { root } = claudeSession(head, tail)
    expect(Object.keys((await readSessionTouched(session, root)).edits)).toContain('/repo/a.ts')
  })

  it('counts the head once, however many times it is asked', async () => {
    const { root } = claudeSession(head, tail)
    await readSessionTools(session, root)
    await readSessionUsage(session, root)
    const tools = await readSessionTools(session, root)
    expect(tools.find((t) => t.name === 'Bash')?.calls).toBe(2)
    expect((await readSessionUsage(session, root))?.output).toBe(115)
  })

  it('counts concurrent first reads once', async () => {
    const { root } = claudeSession(head, tail)
    const [a, b] = await Promise.all([readSessionTools(session, root), readSessionTools(session, root)])
    expect(a.find((t) => t.name === 'Bash')?.calls).toBe(2)
    expect(b.find((t) => t.name === 'Bash')?.calls).toBe(2)
  })

  it('keeps counting calls appended after the head was tallied', async () => {
    const { root, file } = claudeSession(head, tail)
    await readSessionTools(session, root)
    appendFileSync(file, `${JSON.stringify(tool('m5', 'Bash', { command: 'date' }, 1))}\n`)
    const tools = await readSessionTools(session, root)
    expect(tools.find((t) => t.name === 'Bash')?.calls).toBe(3)
    expect((await readSessionUsage(session, root))?.output).toBe(116)
  })

  it('keeps the opening question and the latest reply in the thread', () => {
    const { root } = claudeSession(head, tail)
    const turns = readSessionTranscript(session, root)
    expect(turns[0]).toMatchObject({ role: 'you', text: 'first question' })
    expect(turns.at(-1)).toMatchObject({ role: 'agent', text: 'all done' })
  })

  it('header reads the opening question and the latest reply without a full read', () => {
    const { root } = claudeSession(head, tail)
    const header = readSessionTranscriptHeader(session, root)
    expect(header.hasTurns).toBe(true)
    expect(header.firstUserMessage).toBe('first question')
    expect(header.turns[0]).toMatchObject({ role: 'you', text: 'first question' })
    expect(header.turns.at(-1)).toMatchObject({ role: 'agent', text: 'all done' })
  })
})

describe('a long Codex transcript', () => {
  it('takes the cumulative output total from the latest count, not head plus tail', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mm-long-codex-'))
    const now = new Date()
    const dir = join(
      root,
      '.codex',
      'sessions',
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    )
    mkdirSync(dir, { recursive: true })
    const tokens = (output: number): object => ({
      type: 'event_msg',
      timestamp: AT,
      payload: { type: 'token_count', info: { total_token_usage: { output_tokens: output } } }
    })
    const call = (name: string): object => ({
      type: 'response_item',
      timestamp: AT,
      payload: { type: 'function_call', name, arguments: '{}' }
    })
    const said = (role: string, text: string): object => ({
      type: 'response_item',
      timestamp: AT,
      payload: { type: 'message', role, content: [{ type: 'input_text', text }] }
    })
    const lines = (rows: object[]): string => rows.map((r) => `${JSON.stringify(r)}\n`).join('')
    const pad = JSON.stringify(said('user', `padding ${'x'.repeat(1000)}`))
    writeFileSync(
      join(dir, `rollout-2026-12-18T10-00-00-${id}.jsonl`),
      lines([said('user', 'start'), call('lookup'), tokens(100)]) +
        `${pad}\n`.repeat(Math.ceil(PAST_TAIL_WINDOW / (pad.length + 1))) +
        lines([call('lookup'), tokens(300), said('assistant', 'done')])
    )
    const codex = { cwd: '/nowhere', sessionId: id, facts: { agent: 'codex' } }
    expect((await readSessionUsage(codex, root))?.output).toBe(300)
    expect((await readSessionTools(codex, root)).find((t) => t.name === 'lookup')?.calls).toBe(2)
  })
})
