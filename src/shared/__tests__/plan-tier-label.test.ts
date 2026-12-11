import { describe, expect, it } from 'vitest'
import { planTierLabel } from '../plan-logins'

describe('planTierLabel', () => {
  it('names the Claude max subscription Ultra', () => expect(planTierLabel('max')).toBe('Ultra'))
  it('keeps other tiers', () => {
    expect(planTierLabel('pro')).toBe('Pro')
    expect(planTierLabel('prolite')).toBe('Pro Lite')
    expect(planTierLabel('')).toBe('')
  })
})
