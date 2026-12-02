import { describe, expect, it } from 'vitest'
import { sortByColumn, type SessionEntry } from '../relay-sessions'

function entry(id: string, health: SessionEntry['row']['health']): SessionEntry {
  return { session: { label: id, sessionId: id }, row: { health }, activity: { lastAt: 0 } } as unknown as SessionEntry
}

describe('sortByColumn state', () => {
  it('puts a session waiting on you above an ended one', () => {
    const list = [entry('ended', 'ended'), entry('waiting', 'waiting'), entry('turn', 'your-turn')]
    const sorted = sortByColumn(list, { col: 'state', desc: false }, () => 0).map((e) => e.session.sessionId)
    expect(sorted).toEqual(['waiting', 'turn', 'ended'])
  })
})
