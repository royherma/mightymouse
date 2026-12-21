import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ root: '' }))
vi.mock('../../store/paths', () => ({
  PATHS: {
    get TMP() {
      return `${h.root}/tmp`
    }
  }
}))
vi.mock('../../store/history', () => ({ HISTORY: { readRecent: () => [] } }))

import { MemoryPyramid } from '../memory-pyramid'

const NOON = new Date(2026, 11, 18, 12, 0).getTime()
const moment = (id: string, ts: number, appName: string): string => JSON.stringify({ id, ts, appName, deltaPct: 0 })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOON })
  h.root = mkdtempSync(join(tmpdir(), 'mm-memory-'))
  mkdirSync(join(h.root, 'live-memory'))
  const day = 24 * 3_600_000
  writeFileSync(
    join(h.root, 'live-memory', '2026-12-17.jsonl'),
    ['a', 'b', 'c', 'd'].map((id, i) => moment(id, NOON - day + i, 'Yesterday App')).join('\n')
  )
})
afterEach(() => vi.useRealTimers())

describe('Live Director recall', () => {
  it('asked what just happened, answers with today, not yesterday', () => {
    const memory = new MemoryPyramid()
    memory.recordNote('Figma', 'moved the logo')
    expect(memory.recall({}).matches[0]?.appName).toBe('Figma')
  })

  it('asked about today only, leaves yesterday out', () => {
    const memory = new MemoryPyramid()
    memory.recordNote('Figma', 'moved the logo')
    expect(memory.recall({ day: 'today' }).matches.map((m) => m.appName)).toEqual(['Figma'])
  })
})
