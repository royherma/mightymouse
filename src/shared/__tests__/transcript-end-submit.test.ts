import { describe, expect, it } from 'vitest'
import { SEND_PHRASES_DEFAULT, formatTranscript, takeEndSubmit } from '../transcript-format'

const ON = { pressEnter: true }
const take = (text: string, saved: Record<string, boolean> | undefined = ON, lang = 'en', phrases = SEND_PHRASES_DEFAULT) =>
  takeEndSubmit(text, lang, saved, phrases)

describe('takeEndSubmit: "send it" at the end pastes then presses Enter', () => {
  it('is off by default, so a dictation ending in "send it" pastes untouched', () => {
    expect(takeEndSubmit('Fix the bug, send it.', 'en', undefined, SEND_PHRASES_DEFAULT)).toEqual({ text: 'Fix the bug, send it.', submit: false })
  })

  it('strips each default phrase at the end and submits', () => {
    expect(take('Fix the bug, send it.')).toEqual({ text: 'Fix the bug', submit: true })
    expect(take('Ship the release press enter')).toEqual({ text: 'Ship the release', submit: true })
    expect(take('Ship the release. Hit Enter!')).toEqual({ text: 'Ship the release', submit: true })
  })

  it('matches a hyphenated or glued phrase the way speech-to-text writes it', () => {
    expect(take('Run the tests, press-enter.')).toEqual({ text: 'Run the tests', submit: true })
  })

  it('does not submit when the phrase is mid-sentence', () => {
    expect(take('Send it to Bob tomorrow.')).toEqual({ text: 'Send it to Bob tomorrow.', submit: false })
  })

  it('does not submit on a word that only ends in the phrase', () => {
    expect(take('Please resend it')).toEqual({ text: 'Please resend it', submit: false })
  })

  it('does not run for a non-English dictation', () => {
    expect(take('Arregla el bug, send it.', ON, 'es')).toEqual({ text: 'Arregla el bug, send it.', submit: false })
  })

  it('uses the custom phrase list instead of the defaults', () => {
    expect(take('Book the table, go go go', ON, 'en', 'go go go')).toEqual({ text: 'Book the table', submit: true })
    expect(take('Book the table, send it', ON, 'en', 'go go go')).toEqual({ text: 'Book the table, send it', submit: false })
  })

  it('skips empty entries in the phrase list', () => {
    expect(take('All good', ON, 'en', ' , ,')).toEqual({ text: 'All good', submit: false })
  })

  it('the phrase alone submits with nothing to paste', () => {
    expect(take('Send it.')).toEqual({ text: '', submit: true })
  })

  it('formatTranscript leaves the phrase in place for takeEndSubmit to find', () => {
    expect(formatTranscript('Fix the bug, send it.', 'en', ON)).toContain('send it')
  })

  it('strips repeated trailing send cues (e.g. "send it, send it" or "press enter, send it")', () => {
    expect(take('Fix the bug, send it, send it.')).toEqual({ text: 'Fix the bug', submit: true })
    expect(take('Ship it, press enter, send it!')).toEqual({ text: 'Ship it', submit: true })
    expect(take('Deploy now, and then send it, and send it.')).toEqual({
      text: 'Deploy now',
      submit: true
    })
  })

  it('allows an optional trailing "please" and quotes or ellipsis after the cue', () => {
    expect(take('Fix the bug, send it please.')).toEqual({ text: 'Fix the bug', submit: true })
    expect(take('Fix the bug, send it, please!')).toEqual({ text: 'Fix the bug', submit: true })
    expect(take('Fix the bug, send it…')).toEqual({ text: 'Fix the bug', submit: true })
    expect(take('Fix the bug, send it."')).toEqual({ text: 'Fix the bug', submit: true })
  })
})
