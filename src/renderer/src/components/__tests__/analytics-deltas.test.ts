import { describe, expect, it } from 'vitest'
import { formatPctDelta, formatPtsDelta, formatSpeedDelta, isGranularityAllowed } from '../analytics-helpers'

describe('formatPctDelta', () => {
  it('rises, falls and holds', () => {
    expect(formatPctDelta(150, 100, 'last week', 'runs')).toEqual({ text: '+50%', tone: 'up', title: 'vs last week (100 runs)' })
    expect(formatPctDelta(50, 100, 'last week', 'runs')).toEqual({ text: '-50%', tone: 'down', title: 'vs last week (100 runs)' })
    expect(formatPctDelta(1000, 1001, 'last week', 'runs')).toMatchObject({ text: '0%', tone: 'flat' })
  })

  it('from zero is "new", zero to zero shows nothing', () => {
    expect(formatPctDelta(7, 0, 'yesterday', 'runs')).toEqual({ text: 'new', tone: 'up', title: 'vs yesterday (0 runs)' })
    expect(formatPctDelta(0, 0, 'yesterday', 'runs')).toBeUndefined()
  })

  it('a drop to zero is -100%', () => {
    expect(formatPctDelta(0, 40, 'yesterday', 'runs')).toMatchObject({ text: '-100%', tone: 'down' })
  })
})

describe('formatPtsDelta', () => {
  it('success rate moves in percentage points', () => {
    expect(formatPtsDelta(0.9, 0.8, 'last week', 12)).toEqual({ text: '+10pt', tone: 'up', title: 'vs last week (80%)' })
    expect(formatPtsDelta(0.7, 0.8, 'last week', 12)).toMatchObject({ text: '-10pt', tone: 'down' })
    expect(formatPtsDelta(0.801, 0.8, 'last week', 12)).toMatchObject({ text: '0pt', tone: 'flat' })
  })

  it('no runs last period: nothing to compare', () => {
    expect(formatPtsDelta(0.9, 0, 'last week', 0)).toBeUndefined()
  })
})

describe('formatSpeedDelta', () => {
  it('faster is good news, slower is bad', () => {
    expect(formatSpeedDelta(2.0, 3.0, 'last week')).toEqual({ text: '-1.0s', tone: 'up', title: 'vs last week (3.0s, lower is faster)' })
    expect(formatSpeedDelta(3.5, 3.0, 'last week')).toMatchObject({ text: '+0.5s', tone: 'down' })
  })

  it('a difference under 0.05s is flat', () => {
    expect(formatSpeedDelta(3.04, 3.0, 'last week')).toMatchObject({ text: '0s', tone: 'flat' })
  })

  it('no speed on either side: nothing to compare', () => {
    expect(formatSpeedDelta(0, 3, 'last week')).toBeUndefined()
    expect(formatSpeedDelta(3, 0, 'last week')).toBeUndefined()
  })
})

describe('isGranularityAllowed', () => {
  it('hourly only for a week or less', () => {
    expect(isGranularityAllowed('hour', 'weekly', 7)).toBe(true)
    expect(isGranularityAllowed('hour', '14d', 14)).toBe(false)
    expect(isGranularityAllowed('hour', 'alltime', 3)).toBe(false)
    expect(isGranularityAllowed('hour', 'custom', 0)).toBe(false)
  })

  it('daily up to a year, and always for all time', () => {
    expect(isGranularityAllowed('day', 'year', 366)).toBe(true)
    expect(isGranularityAllowed('day', 'custom', 400)).toBe(false)
    expect(isGranularityAllowed('day', 'alltime', 900)).toBe(true)
  })

  it('weekly and monthly always', () => {
    expect(isGranularityAllowed('week', 'custom', 900)).toBe(true)
    expect(isGranularityAllowed('month', 'daily', 1)).toBe(true)
  })
})
