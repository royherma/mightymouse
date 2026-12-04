import { describe, expect, it } from 'vitest'
import { favoritesFirst } from '../model-sheet'

const opt = (id: string): { id: string } => ({ id })
const OPTIONS = ['claude:opus', 'claude:sonnet', 'codex:gpt-5', 'cursor:auto'].map(opt)
const ids = (list: { id: string }[]): string[] => list.map((o) => o.id)

describe('favoritesFirst', () => {
  it('lists a favorite once, in the starred block, and never again in the rest', () => {
    const { starred, rest } = favoritesFirst(OPTIONS, ['codex:gpt-5'])
    expect(ids(starred)).toEqual(['codex:gpt-5'])
    expect(ids(rest)).toEqual(['claude:opus', 'claude:sonnet', 'cursor:auto'])
  })

  it('keeps the menu order for starred models, not the order they were starred in', () => {
    expect(ids(favoritesFirst(OPTIONS, ['cursor:auto', 'claude:opus']).starred)).toEqual(['claude:opus', 'cursor:auto'])
  })

  it('ignores a saved favorite that is no longer on offer', () => {
    const { starred, rest } = favoritesFirst(OPTIONS, ['gone:model'])
    expect(starred).toEqual([])
    expect(ids(rest)).toEqual(ids(OPTIONS))
  })

  it('with no favorites saved, everything is in the rest', () => {
    expect(favoritesFirst(OPTIONS, undefined)).toEqual({ starred: [], rest: OPTIONS })
  })
})
