import { describe, expect, it } from 'vitest'
import { SEND_PHRASES_DEFAULT, takeEndSendHere, takeEndSubmit } from '../transcript-format'

const ON = { pressEnter: true }
const take = (text: string, saved: Record<string, boolean> | undefined = ON, lang = 'en') =>
  takeEndSendHere(text, lang, saved)

describe('takeEndSendHere: "send it here" at the end', () => {
  it('is off by default and off for other languages', () => {
    expect(take('Fix the bug, send it here.', {})).toEqual({ text: 'Fix the bug, send it here.', sendHere: false })
    expect(take('Arregla el bug, send it here.', ON, 'es').sendHere).toBe(false)
  })

  it.each([
    ['Fix the bug, send it here.', 'Fix the bug'],
    ['Fix the bug and then paste it here', 'Fix the bug'],
    ['Fix the bug. Send here!', 'Fix the bug'],
    ['Fix the bug, send-it here', 'Fix the bug'],
    ['Is the build green? Send it here.', 'Is the build green?']
  ])('"%s" pastes "%s"', (said, pasted) => {
    expect(take(said)).toEqual({ text: pasted, sendHere: true })
  })

  it.each([
    'Send it here tomorrow morning',
    'Please resend it here',
    'Fix the bug, send it',
    'Who is here'
  ])('"%s" is left alone', (said) => {
    expect(take(said)).toEqual({ text: said, sendHere: false })
  })

  it('the phrase alone presses Enter with nothing to paste', () => {
    expect(take('Send it here.')).toEqual({ text: '', sendHere: true })
  })

  it('plain "send it" does not swallow the "here" version', () => {
    expect(takeEndSubmit('Fix the bug, send it here', 'en', ON, SEND_PHRASES_DEFAULT).submit).toBe(false)
  })

  it('keeps the final period when one-liner trimming is off', () => {
    expect(take('Fix the bug. Send it here.', { pressEnter: true, lonePeriod: false }).text).toBe('Fix the bug.')
  })
})
