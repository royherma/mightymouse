import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { readSessionTranscript } from '../session-transcript'

const id = '5d0e1f2a-c7b4-402d-ac6c-dfc31f7c5e75'

const user = (text: string, at: string, extra: object = {}) => ({
  type: 'user',
  timestamp: at,
  message: { role: 'user', content: [{ type: 'text', text }] },
  ...extra
})
const agent = (text: string, at: string) => ({
  type: 'assistant',
  timestamp: at,
  message: { role: 'assistant', content: [{ type: 'text', text }] }
})

function transcript(records: object[]) {
  const root = mkdtempSync(join(tmpdir(), 'mm-tx-paste-'))
  const dir = join(root, '.claude', 'projects', '-cwd')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.jsonl`), records.map((r) => JSON.stringify(r)).join('\n'))
  return readSessionTranscript({ cwd: '/cwd', sessionId: id }, root)
}

describe('a picture pasted into Claude shows on the turn that pasted it', () => {
  it('the later meta record puts the real path on the "[Image #1]" turn', () => {
    const turns = transcript([
      user('what is wrong here [Image #1]', '2026-11-20T10:00:00.000Z', { promptId: 'p1' }),
      user('[Image: source: /Users/dev/Desktop/shot.png]', '2026-11-20T10:00:00.100Z', { promptId: 'p1', isMeta: true }),
      agent('The button overlaps.', '2026-11-20T10:00:05.000Z')
    ])
    expect(turns.map((t) => [t.role, t.files])).toEqual([
      ['you', ['/Users/dev/Desktop/shot.png']],
      ['agent', undefined]
    ])
  })

  it('two pictures in one message both land, and a repeated source counts once', () => {
    const turns = transcript([
      user('compare [Image #1] with [Image #2]', '2026-11-20T10:00:00.000Z', { promptId: 'p2' }),
      user('[Image: source: /tmp/a.png]', '2026-11-20T10:00:00.100Z', { promptId: 'p2', isMeta: true }),
      user('[Image: source: /tmp/b.jpg]', '2026-11-20T10:00:00.200Z', { promptId: 'p2', isMeta: true }),
      user('[Image: source: /tmp/a.png]', '2026-11-20T10:00:00.300Z', { promptId: 'p2', isMeta: true })
    ])
    expect(turns[0].files).toEqual(['/tmp/a.png', '/tmp/b.jpg'])
  })

  it('a source from a different prompt is not pinned on this turn', () => {
    const turns = transcript([
      user('look [Image #1]', '2026-11-20T10:00:00.000Z', { promptId: 'p3' }),
      user('[Image: source: /tmp/other.png]', '2026-11-20T10:00:00.100Z', { promptId: 'p4', isMeta: true })
    ])
    expect(turns[0].files).toBeUndefined()
  })

  it('a meta line that is not exactly an image source adds nothing', () => {
    const turns = transcript([
      user('look [Image #1]', '2026-11-20T10:00:00.000Z', { promptId: 'p5' }),
      user('note [Image: source: /tmp/x.png]', '2026-11-20T10:00:00.100Z', { promptId: 'p5', isMeta: true }),
      user('[Image: source: relative/x.png]', '2026-11-20T10:00:00.200Z', { promptId: 'p5', isMeta: true })
    ])
    expect(turns[0].files).toBeUndefined()
  })

  it('a meta source with no "[Image #N]" turn before it adds nothing', () => {
    const turns = transcript([
      user('plain ask', '2026-11-20T10:00:00.000Z', { promptId: 'p6' }),
      user('[Image: source: /tmp/x.png]', '2026-11-20T10:00:00.100Z', { promptId: 'p6', isMeta: true })
    ])
    expect(turns.map((t) => t.files)).toEqual([undefined])
  })
})
