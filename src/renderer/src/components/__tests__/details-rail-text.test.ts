import { describe, expect, it } from 'vitest'
import type { AgentTranscriptTurn } from '../../../../shared/types'
import { proofMoments } from '../proof-moments'
import { workingOn } from '../working-on'

const t = (role: AgentTranscriptTurn['role'], at: number, text: string, files?: string[]): AgentTranscriptTurn => ({
  role,
  at,
  text,
  ...(files ? { files } : {})
})

describe('proofMoments', () => {
  it('lists turns with pictures or links, newest first', () => {
    const out = proofMoments([
      t('you', 1, 'here is the bug', ['/tmp/bug.png']),
      t('agent', 2, 'fixed it, nothing to show'),
      t('agent', 3, 'Deployed: https://shop.example.com/cart. Shot at /Users/dev/shop/after.png')
    ])
    expect(out).toEqual([
      { at: 3, who: 'Agent', media: ['/Users/dev/shop/after.png'], links: ['https://shop.example.com/cart'] },
      { at: 1, who: 'You', media: ['/tmp/bug.png'], links: [] }
    ])
  })

  it('a picture or link shown again is kept only at its newest mention', () => {
    const out = proofMoments([
      t('agent', 1, 'see https://a.example.com', ['/tmp/a.png']),
      t('agent', 2, 'again https://a.example.com', ['/tmp/a.png'])
    ])
    expect(out).toEqual([{ at: 2, who: 'Agent', media: ['/tmp/a.png'], links: ['https://a.example.com'] }])
  })

  it('skips tool turns, links the user pasted, and files that are not pictures or video', () => {
    const out = proofMoments([
      t('tool', 1, 'screenshot /tmp/tool.png https://tool.example.com'),
      t('you', 2, 'look at https://competitor.example.com', ['/tmp/notes.md'])
    ])
    expect(out).toEqual([])
  })

  it('trims punctuation and markdown off the end of a link', () => {
    const out = proofMoments([t('agent', 1, 'Live at **https://x.example.com/a**, and https://y.example.com/b?q=1.')])
    expect(out[0].links).toEqual(['https://x.example.com/a', 'https://y.example.com/b?q=1'])
  })
})

describe('workingOn', () => {
  it('the recap wins when there is one', () => {
    expect(workingOn('  Fixing checkout  ', 'line one')).toBe('Fixing checkout')
  })

  it('no recap: the first 3 non-empty lines of what the agent said', () => {
    expect(workingOn('  ', 'one\n\n  two  \nthree\nfour')).toBe('one\ntwo\nthree')
  })

  it('long text is cut at 280 characters with an ellipsis', () => {
    const out = workingOn(undefined, 'word '.repeat(100))
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(281)
    expect(workingOn(undefined, 'x'.repeat(280))).toBe('x'.repeat(280))
  })

  it('nothing said yet', () => {
    expect(workingOn(undefined, undefined)).toBe('Nothing reported yet.')
    expect(workingOn('', '   ')).toBe('Nothing reported yet.')
  })
})
