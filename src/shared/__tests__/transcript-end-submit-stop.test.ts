import { describe, expect, it } from 'vitest'
import { SEND_PHRASES_DEFAULT, takeEndSubmit } from '../transcript-format'

describe('takeEndSubmit keeps the full stop of the sentence before "send it"', () => {
  it('several sentences keep their last full stop', () => {
    expect(takeEndSubmit('Fix it. Then run the tests. Send it.', 'en', { pressEnter: true }, SEND_PHRASES_DEFAULT).text).toBe(
      'Fix it. Then run the tests.'
    )
  })

  it('with "No period on one-liners" off, a one-liner keeps its full stop', () => {
    expect(
      takeEndSubmit('Fix the bug. Send it.', 'en', { pressEnter: true, lonePeriod: false }, SEND_PHRASES_DEFAULT).text
    ).toBe('Fix the bug.')
  })
})
