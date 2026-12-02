import { describe, it, expect } from 'vitest'
import { agentLabel, agentVendor, isGeneratedTag } from '../relay-status'

describe('Antigravity rows', () => {
  it("the placeholder agy-<pid> tag is machine-made, so it never shows as the row's name", () => {
    expect(isGeneratedTag('agy-48213')).toBe(true)
    expect(isGeneratedTag('pid 48213')).toBe(true)
  })

  it('a branch that only starts with agy- is a real name', () => {
    expect(isGeneratedTag('agy-login-fix')).toBe(false)
    expect(isGeneratedTag('my-agy-12')).toBe(false)
    expect(isGeneratedTag('agy-')).toBe(false)
  })

  it('reads as Antigravity with the Gemini mark, and OpenCode as its own', () => {
    expect(agentLabel('antigravity')).toBe('Antigravity')
    expect(agentVendor('antigravity')).toBe('gemini')
    expect(agentLabel('opencode')).toBe('OpenCode')
    expect(agentVendor('opencode')).toBe('opencode')
  })
})
