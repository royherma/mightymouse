import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupKeyFor, sortByColumn, type SessionEntry } from '../relay-sessions'

type Row = Partial<SessionEntry['row']>

function entry(id: string, row: Row = {}, lastAt = 0, since?: number): SessionEntry {
  return {
    session: { label: id, sessionId: id, since },
    row: { health: 'connected', ...row },
    activity: { lastAt }
  } as unknown as SessionEntry
}

const ids = (list: SessionEntry[]): string[] => list.map((e) => e.session.sessionId as string)
const noCpu = (): number => 0

describe('sortByColumn', () => {
  it('sorts names case-insensitively and flips on desc', () => {
    const list = [entry('b', { name: 'beta' }), entry('a', { name: 'Alpha' }), entry('c', { name: 'charlie' })]
    expect(ids(sortByColumn(list, { col: 'name', desc: false }, noCpu))).toEqual(['a', 'b', 'c'])
    expect(ids(sortByColumn(list, { col: 'name', desc: true }, noCpu))).toEqual(['c', 'b', 'a'])
  })

  it('keeps a row with no model at the bottom in both directions', () => {
    const list = [entry('none'), entry('opus', { model: 'Opus 5' }), entry('gpt', { model: 'GPT-5' })]
    expect(ids(sortByColumn(list, { col: 'model', desc: false }, noCpu))).toEqual(['gpt', 'opus', 'none'])
    expect(ids(sortByColumn(list, { col: 'model', desc: true }, noCpu))).toEqual(['opus', 'gpt', 'none'])
  })

  it('falls back to the project folder when a session has no name', () => {
    const list = [entry('z', { repo: 'zeta' }), entry('m', { name: 'mid' })]
    expect(ids(sortByColumn(list, { col: 'name', desc: false }, noCpu))).toEqual(['m', 'z'])
  })

  it('sorts CPU by the number the caller measures, busiest first when desc', () => {
    const cpu: Record<string, number> = { idle: 1, busy: 90, mid: 30 }
    const list = [entry('idle'), entry('busy'), entry('mid')]
    const of = (e: SessionEntry): number => cpu[e.session.sessionId as string]
    expect(ids(sortByColumn(list, { col: 'load', desc: true }, of))).toEqual(['busy', 'mid', 'idle'])
  })

  it('sorts last activity, newest first when desc', () => {
    const list = [entry('old', {}, 100), entry('new', {}, 300), entry('mid', {}, 200)]
    expect(ids(sortByColumn(list, { col: 'activity', desc: true }, noCpu))).toEqual(['new', 'mid', 'old'])
    expect(ids(sortByColumn(list, { col: 'activity', desc: false }, noCpu))).toEqual(['old', 'mid', 'new'])
  })

  it('orders state your-turn, working, connected, ended', () => {
    const list = [
      entry('ended', { health: 'ended' }),
      entry('conn', { health: 'connected' }),
      entry('turn', { health: 'your-turn' }),
      entry('work', { health: 'working' })
    ]
    expect(ids(sortByColumn(list, { col: 'state', desc: false }, noCpu))).toEqual(['turn', 'work', 'conn', 'ended'])
  })

  it('breaks ties by most recent activity whatever the direction', () => {
    const list = [entry('older', { model: 'Opus 5' }, 100), entry('newer', { model: 'Opus 5' }, 500)]
    expect(ids(sortByColumn(list, { col: 'model', desc: false }, noCpu))).toEqual(['newer', 'older'])
    expect(ids(sortByColumn(list, { col: 'model', desc: true }, noCpu))).toEqual(['newer', 'older'])
  })

  it('does not reorder the array it was given', () => {
    const list = [entry('b', { name: 'b' }), entry('a', { name: 'a' })]
    sortByColumn(list, { col: 'name', desc: false }, noCpu)
    expect(ids(list)).toEqual(['b', 'a'])
  })
})

describe('groupKeyFor model and start day', () => {
  afterEach(() => vi.useRealTimers())

  it('groups by model, falling back to the app when the model is unknown', () => {
    expect(groupKeyFor(entry('a', { model: ' Opus 5 ', agent: 'Claude Code' }), 'model')).toBe('Opus 5')
    expect(groupKeyFor(entry('b', { model: '  ', agent: 'Codex' }), 'model')).toBe('Codex')
    expect(groupKeyFor(entry('c'), 'model')).toBe('')
  })

  it('buckets the start time into Today, Yesterday, This week and Older by local midnight', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0))
    const at = (d: number, h: number): number => new Date(2026, 11, d, h, 0, 0).getTime()
    const day = (since?: number): string => groupKeyFor(entry('x', {}, 0, since), 'started')
    expect(day(at(10, 0))).toBe('Today')
    expect(day(at(9, 23))).toBe('Yesterday')
    expect(day(at(9, 0))).toBe('Yesterday')
    expect(day(at(8, 23))).toBe('This week')
    expect(day(at(4, 0))).toBe('This week')
    expect(day(at(3, 23))).toBe('Older')
    expect(day(undefined)).toBe('')
  })
})
