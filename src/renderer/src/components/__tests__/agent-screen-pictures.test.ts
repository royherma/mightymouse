import { describe, expect, it } from 'vitest'
import { placeholderCells } from '../agent-screen-pictures'

const P = '\u{10EEEE}'

describe('placeholderCells', () => {
  it('reads row and column marks as Claude Code writes them', () => {
    const text = `${P}ͥ̅${P}ͥ̍${P}ͥ̎`
    expect(placeholderCells(text, 43)).toEqual([
      { id: 43, row: 19, col: 0 },
      { id: 43, row: 19, col: 1 },
      { id: 43, row: 19, col: 2 }
    ])
  })

  it('carries row and column on from the cell to the left when marks are left out', () => {
    expect(placeholderCells(`${P}̍̎${P}${P}`, 7)).toEqual([
      { id: 7, row: 1, col: 2 },
      { id: 7, row: 1, col: 3 },
      { id: 7, row: 1, col: 4 }
    ])
  })

  it('adds the third mark as the high byte of the picture id', () => {
    expect(placeholderCells(`${P}̅̅̍`, 5)[0]).toEqual({ id: 5 | (1 << 24), row: 0, col: 0 })
  })

  it('leaves ordinary characters as null', () => {
    expect(placeholderCells(`a${P}b`, 1)).toEqual([null, { id: 1, row: 0, col: 0 }, null])
  })
})
