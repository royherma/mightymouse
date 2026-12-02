import { describe, it, expect } from 'vitest'
import { cutsReplyShort, isAcknowledgement, isCorrection } from '../companion-barge-in'

describe('isAcknowledgement', () => {
  it.each(['Okay', 'Okay, okay', 'cool thanks', 'Got it.', 'thank you', 'All right!', "That's great", 'ok k'])(
    'treats %j as a nod to the reply',
    (said) => {
      expect(isAcknowledgement(said)).toBe(true)
    }
  )

  it.each([
    'yes',
    'yeah do it',
    'okay open Safari',
    'thanks, now email it to Sam',
    'okay okay okay okay okay okay',
    '',
    '...'
  ])('does not treat %j as a nod', (said) => {
    expect(isAcknowledgement(said)).toBe(false)
  })
})

describe('isCorrection with "I meant"', () => {
  it.each(['I meant the other tab', 'i mean the blue one'])('treats %j as aimed at the running turn', (said) => {
    expect(isCorrection(said)).toBe(true)
  })

  it.each(['I need the other tab', 'I'])('does not treat %j as a correction', (said) => {
    expect(isCorrection(said)).toBe(false)
  })
})

describe('cutsReplyShort', () => {
  it.each(['stop', 'okay thanks', 'no, the other one', 'I meant Chrome', 'Hey Mighty, open Notes'])(
    'cuts the spoken reply for %j',
    (draft) => {
      expect(cutsReplyShort(draft)).toBe(true)
    }
  )

  it.each(['yes', 'the weather looks nice today', 'open Notes'])('lets the reply keep talking over %j', (draft) => {
    expect(cutsReplyShort(draft)).toBe(false)
  })
})
