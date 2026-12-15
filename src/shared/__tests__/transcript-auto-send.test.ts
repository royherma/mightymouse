import { describe, expect, it } from 'vitest'
import { takeAutoSendCue } from '../transcript-format'

describe('saying "auto send" at the end', () => {
  it.each([
    ['Fix the login button, auto send.', 'Fix the login button'],
    ['Fix the login button. Auto-send!', 'Fix the login button.'],
    ['Fix the login button and then autosend', 'Fix the login button'],
    ['First line\nand now auto send', 'First line']
  ])('%s sends the words without the cue', (said, text) => {
    expect(takeAutoSendCue(said)).toEqual({ text, autoSend: true })
  })

  it.each(['The auto send button is broken', 'Auto send is too slow. Fix it.', 'Did it auto sender', 'Auto send.', ''])(
    'does nothing to: %s',
    (said) => {
      expect(takeAutoSendCue(said)).toEqual({ text: said, autoSend: false })
    }
  )
})

it.each(["Draft the reply to Sam but don't auto send.", 'Draft the reply to Sam, do not auto-send', 'Draft it and never auto send'])(
  'being told not to auto send does not auto send: %s',
  (said) => {
    expect(takeAutoSendCue(said)).toEqual({ text: said, autoSend: false })
  }
)
