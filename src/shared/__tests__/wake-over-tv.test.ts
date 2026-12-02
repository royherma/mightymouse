import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matchWakePhrase } from '../companion-barge-in'

// Real Parakeet transcripts of "hey mighty" over a TV bed; regenerate with scripts/wake-offline-check.mjs.
interface Row { clip: string; tv: number; heard: string; wakeModelPeak: number | null }
const { rows } = JSON.parse(readFileSync(join(__dirname, 'fixtures/wake-over-tv.json'), 'utf8')) as { rows: Row[] }

const NAME_IN_TEXT = /\b(hey|hi|ok|okay)[,.]?\s+(mighty)\b/i
const hitRate = (set: Row[]): number => set.filter((r) => matchWakePhrase(r.heard).addressed).length / set.length

describe('hey mighty over TV, offline transcripts', () => {
  it('wakes on every clean clip', () => {
    const clean = rows.filter((r) => r.tv === 0)
    expect(clean.length).toBeGreaterThan(10)
    expect(hitRate(clean)).toBe(1)
  })

  it('wakes whenever the exact name survives into the transcript, even after TV talk', () => {
    const named = rows.filter((r) => r.tv > 0 && NAME_IN_TEXT.test(r.heard))
    expect(named.length).toBeGreaterThanOrEqual(10)
    const missed = named.filter((r) => !matchWakePhrase(r.heard).addressed).map((r) => r.heard)
    expect(missed).toEqual([])
  })

  it('keeps the TV-only commentary from waking it', () => {
    const tvOnly = rows.filter((r) => r.tv > 0 && !/\bmighty|marty\b/i.test(r.heard))
    expect(tvOnly.filter((r) => matchWakePhrase(r.heard).addressed).map((r) => r.heard)).toEqual([])
  })

  it('does not act on TV words glued after the name', () => {
    expect(matchWakePhrase('And they led by twenty-six at the end of one hey mighty the warriors have given them')).toEqual({ addressed: true, request: '' })
    expect(matchWakePhrase('And they led by twenty six at the end of one. Hey mighty play some music.')).toEqual({ addressed: true, request: 'play some music.' })
  })
})
