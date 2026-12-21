import { describe, expect, it } from 'vitest'
import { hasAutoSendEndCue, matchCancelPhrase, takeEndSendHere } from '../transcript-format'

describe('told not to send', () => {
  it('the other two voice cues already respect "don\'t"', () => {
    expect(hasAutoSendEndCue("It's a draft, don't auto send")).toBe(false)
    expect(matchCancelPhrase("don't cancel recording")).toBe(false)
  })

  it('"don\'t send it here" does not press Enter', () => {
    const said = "That channel is public, don't send it here"
    expect(takeEndSendHere(said, 'en', { pressEnter: true })).toEqual({ text: said, sendHere: false })
  })
})
