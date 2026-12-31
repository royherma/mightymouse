import { describe, expect, it } from 'vitest'
import {
  CANCEL_PHRASES_DEFAULT,
  START_PHRASES_DEFAULT,
  hasAutoSendEndCue,
  matchCancelPhrase,
  matchStartPhrase
} from '../transcript-format'

describe('matchStartPhrase', () => {
  it('fires on a start phrase said on its own or after a short lead-in', () => {
    expect(matchStartPhrase('start typing', START_PHRASES_DEFAULT)).toBe(true)
    expect(matchStartPhrase('Okay, start typing.', START_PHRASES_DEFAULT)).toBe(true)
    expect(matchStartPhrase('  Type this!  ', START_PHRASES_DEFAULT)).toBe(true)
  })

  it('does not fire when negated or tacked onto a longer sentence', () => {
    expect(matchStartPhrase("don't start typing", START_PHRASES_DEFAULT)).toBe(false)
    expect(matchStartPhrase('please never start talking', START_PHRASES_DEFAULT)).toBe(false)
    expect(matchStartPhrase('I am about to start talking', START_PHRASES_DEFAULT)).toBe(false)
    expect(matchStartPhrase('dictate', START_PHRASES_DEFAULT)).toBe(false)
  })

  it('tolerates a hyphen or extra spaces between the words', () => {
    expect(matchStartPhrase('start-typing', START_PHRASES_DEFAULT)).toBe(true)
    expect(matchStartPhrase('start   talking', START_PHRASES_DEFAULT)).toBe(true)
  })

  it('does not fire when the phrase is mid-sentence', () => {
    expect(matchStartPhrase('start typing the email to Dana', START_PHRASES_DEFAULT)).toBe(false)
  })

  it('does not fire on a word that merely ends with the phrase', () => {
    expect(matchStartPhrase('restart typing', START_PHRASES_DEFAULT)).toBe(false)
    expect(matchStartPhrase('predictate', START_PHRASES_DEFAULT)).toBe(false)
  })

  it('uses the caller list, ignoring blank entries and punctuation in a phrase', () => {
    expect(matchStartPhrase('go mouse', ' , go mouse!, ')).toBe(true)
    expect(matchStartPhrase('start typing', 'go mouse')).toBe(false)
  })

  it('is false for empty speech', () => {
    expect(matchStartPhrase('   ', START_PHRASES_DEFAULT)).toBe(false)
  })
})

describe('matchCancelPhrase', () => {
  it('fires on a cancel phrase at the end of what was said', () => {
    expect(matchCancelPhrase('cancel dictation')).toBe(true)
    expect(matchCancelPhrase('ugh never mind, cancel recording.')).toBe(true)
  })

  it('does not fire when told not to', () => {
    expect(matchCancelPhrase("don't cancel dictation")).toBe(false)
    expect(matchCancelPhrase('please never cancel recording')).toBe(false)
    expect(matchCancelPhrase('I do not want you to cancel dictation')).toBe(false)
  })

  it('does not fire mid-sentence or on a different phrase', () => {
    expect(matchCancelPhrase('cancel dictation was a bad idea')).toBe(false)
    expect(matchCancelPhrase('cancel the meeting')).toBe(false)
  })

  it('takes a custom list', () => {
    expect(matchCancelPhrase('scrap that', 'scrap that')).toBe(true)
    expect(matchCancelPhrase('cancel dictation', 'scrap that')).toBe(false)
  })

  it('defaults to the shipped cancel phrases', () => {
    expect(CANCEL_PHRASES_DEFAULT.split(',').every((p) => matchCancelPhrase(p.trim()))).toBe(true)
  })

  it('is false for empty speech', () => {
    expect(matchCancelPhrase('')).toBe(false)
  })
})

describe('hasAutoSendEndCue', () => {
  it('fires when the dictation ends with auto send', () => {
    expect(hasAutoSendEndCue('fix the login bug auto send')).toBe(true)
    expect(hasAutoSendEndCue('Fix the login bug, and then auto-send.')).toBe(true)
    expect(hasAutoSendEndCue('autosend')).toBe(true)
  })

  it('does not fire when told not to', () => {
    expect(hasAutoSendEndCue('draft it but do not auto send')).toBe(false)
    expect(hasAutoSendEndCue("draft it, don't auto send")).toBe(false)
  })

  it('does not fire when auto send is only mentioned mid-sentence', () => {
    expect(hasAutoSendEndCue('the auto send button is broken')).toBe(false)
  })
})
