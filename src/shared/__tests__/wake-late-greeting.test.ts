import { describe, expect, it } from 'vitest'
import { matchWakePhrase } from '../companion-barge-in'

describe('matchWakePhrase: "hey mighty" heard after the first three words', () => {
  it.each([
    ['the news said tonight hey mighty', ''],
    ['and then the weather hey Mighty.', ''],
    ['the news said tonight hey mighty tired', ''],
    ['so the TV was on, hey mighty, open safari', 'open safari'],
    ['so the TV was on, hey Mighty Mouse, close this tab.', 'close this tab.'],
    ['talking over the show okay mighty play music', 'play music'],
    ['talking over the show hey mighty stop', 'stop']
  ])('hears %s', (text, request) => {
    expect(matchWakePhrase(text)).toEqual({ addressed: true, request })
  })

  it.each([
    'the news said tonight mighty',
    'the news said tonight hey marty',
    'the news said tonight hey mit open safari',
    'that was a mighty big storm last night'
  ])('ignores %s', (text) => {
    expect(matchWakePhrase(text)).toEqual({ addressed: false, request: '' })
  })
})
