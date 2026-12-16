import { describe, expect, it } from 'vitest'
import { splitVoiceAppHandoff, stripTaskPrefix } from '../voice-apps'

describe('voice-apps prompt parsing', () => {
  it('strips "open Skydive and tell it to ..." down to the clean task', () => {
    expect(
      stripTaskPrefix(
        'Open skydive and tell it to basically write the best prompts for each of these windows',
        'Skydive'
      )
    ).toBe('basically write the best prompts for each of these windows')
  })

  it('strips "tell it to" when passed an already-split task fragment', () => {
    expect(stripTaskPrefix('tell it to check my email', 'Skydive')).toBe('check my email')
    expect(stripTaskPrefix('ask it to draw a cat', 'Skydive')).toBe('draw a cat')
  })

  it('routes "Open skydive and tell it to ..." to Sending to Skydive', () => {
    const hit = splitVoiceAppHandoff(
      'Open skydive and tell it to basically write the best prompts for each of these windows'
    )
    expect(hit).not.toBeNull()
    expect(hit?.before).toBe('')
    expect(hit?.label).toBe('Sending to Skydive')
  })
})
