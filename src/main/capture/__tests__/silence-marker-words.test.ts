import { describe, expect, it } from 'vitest'
import { countWords } from '../whisper'

describe('sound labels never count as speech (a Hey Mighty turn starts only on real words)', () => {
  it.each(['(clattering)', '(upbeat music)', '*laughs*', '[Music]', '[ Silence ]', '(clattering) (door closes)', '...', ' - ', '♪ ♪'])('"%s" is zero words', (heard) => {
    expect(countWords(heard)).toBe(0)
  })

  it('speech next to a sound label still counts', () => {
    expect(countWords('(clattering) open Slack')).toBe(2)
    expect(countWords('*coughs* what time is it?')).toBe(4)
  })

  it("contractions stay one word and punctuation is not a word", () => {
    expect(countWords("don't close it, please.")).toBe(4)
  })
})
