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

describe('voice-apps task left for Skydive after the lead-in is gone', () => {
  it.each([
    ['use Skydive to open Calculator', 'open Calculator'],
    ['start Skydive and draw something on AutoDraw', 'draw something on AutoDraw'],
    ['ask Skydive to check my email', 'check my email'],
    ['draw a cat with Skydive', 'draw a cat'],
    ['Skydive, please have it summarize this page', 'summarize this page'],
    ['open Skydive and let them pick a color', 'pick a color'],
    ['please tell it to book a flight', 'book a flight']
  ])('%j becomes %j', (said, task) => {
    expect(stripTaskPrefix(said, 'Skydive')).toBe(task)
  })

  it('a lead-in cut off before the task gives back the whole transcript', () => {
    expect(stripTaskPrefix('tell it to', 'Skydive')).toBe('tell it to')
    expect(stripTaskPrefix('Open Skydive and tell it to', 'Skydive')).toBe('Open Skydive and tell it to')
  })

  it('does not eat a task that only starts with the letters of "to"', () => {
    expect(stripTaskPrefix('Skydive, tomorrow book a flight', 'Skydive')).toBe('tomorrow book a flight')
  })
})
