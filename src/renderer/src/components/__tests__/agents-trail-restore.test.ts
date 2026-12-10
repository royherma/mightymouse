import { describe, expect, it } from 'vitest'
import { AGENTS_TRAIL_MAX, EMPTY_TRAIL, parseTrail, trailMove, type AgentsSpot, type AgentsTrail } from '../agents-trail'

const spot = (label: string | null, tableId: string | null = null, fromTable = false): AgentsSpot => ({ label, tableId, fromTable })

describe('parseTrail (back trail saved across a window reload)', () => {
  it('round-trips a saved trail', () => {
    let t: AgentsTrail = EMPTY_TRAIL
    t = trailMove(t, spot(null, 'proj-1', false), true)
    t = trailMove(t, spot('api-server', 'proj-1', true), true)
    expect(parseTrail(JSON.stringify(t))).toEqual(t)
  })

  it('nothing saved or unreadable text restores nothing', () => {
    expect(parseTrail(null)).toBeNull()
    expect(parseTrail('')).toBeNull()
    expect(parseTrail('{"back": [')).toBeNull()
    expect(parseTrail('null')).toBeNull()
  })

  it('a bad current spot or a missing list restores nothing', () => {
    const back = [spot('a')]
    expect(parseTrail(JSON.stringify({ back, ahead: [], at: { label: 3, tableId: null, fromTable: false } }))).toBeNull()
    expect(parseTrail(JSON.stringify({ back, ahead: [], at: { label: 'a', tableId: null } }))).toBeNull()
    expect(parseTrail(JSON.stringify({ back, at: spot('a') }))).toBeNull()
    expect(parseTrail(JSON.stringify({ back: 'a', ahead: [], at: spot('a') }))).toBeNull()
  })

  it('drops only the malformed steps from the back and ahead lists', () => {
    const raw = JSON.stringify({
      back: [spot('one'), { label: 'two', tableId: 7, fromTable: false }, null, spot('three', 'p', true)],
      ahead: [{ label: 'x' }, spot('four')],
      at: spot('here')
    })
    expect(parseTrail(raw)).toEqual({ back: [spot('one'), spot('three', 'p', true)], ahead: [spot('four')], at: spot('here') })
  })

  it('an oversized saved trail keeps only the newest steps', () => {
    const many = Array.from({ length: AGENTS_TRAIL_MAX + 5 }, (_, i) => spot(`s${i}`))
    const out = parseTrail(JSON.stringify({ back: many, ahead: many, at: spot('here') }))
    expect(out?.back).toHaveLength(AGENTS_TRAIL_MAX)
    expect(out?.back[0].label).toBe('s5')
    expect(out?.back.at(-1)?.label).toBe(`s${AGENTS_TRAIL_MAX + 4}`)
    expect(out?.ahead).toHaveLength(AGENTS_TRAIL_MAX)
  })
})
