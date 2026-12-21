import { describe, expect, it } from 'vitest'
import { classifyDirectorIntent } from '../live-director'

describe('classifyDirectorIntent', () => {
  it('detects pure stop utterances whether idle or busy', () => {
    expect(classifyDirectorIntent('stop', true).intent).toBe('stop')
    expect(classifyDirectorIntent('Wait!', true).intent).toBe('stop')
    expect(classifyDirectorIntent('cancel', false).intent).toBe('stop')
  })

  it('detects pure acknowledgements without disturbing worker', () => {
    expect(classifyDirectorIntent('okay', true).intent).toBe('ack')
    expect(classifyDirectorIntent('looks good!', false).intent).toBe('ack')
  })

  it('steers when correction prefix is spoken while worker is busy', () => {
    const res = classifyDirectorIntent('actually, make the header sticky instead', true)
    expect(res.intent).toBe('steer')
    expect(res.cleaned).toBe('make the header sticky instead')
  })

  it('queues normal feedback while worker is busy and directs when idle', () => {
    expect(classifyDirectorIntent('add a zoom at 0:12', true).intent).toBe('queue')
    expect(classifyDirectorIntent('add a zoom at 0:12', false).intent).toBe('direct')
  })
})
