// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { GroupMark, modelVendor } from '../AgentMark'

describe('modelVendor', () => {
  it.each([
    ['Opus 5.5', 'claude'],
    ['claude-sonnet-5-5', 'claude'],
    ['GPT-5.5', 'codex'],
    ['Gemini 4 Neon', 'gemini'],
    ['grok-4', 'grok'],
    ['DeepSeek V4', 'deepseek'],
    ['Kimi K3', 'kimi'],
    ['Qwen3 Coder', 'qwen'],
    ['GLM-5', 'glm']
  ])('%s -> %s', (model, vendor) => {
    expect(modelVendor(model)).toBe(vendor)
  })

  it('an unknown model has no vendor', () => {
    expect(modelVendor('Mystery-7')).toBeUndefined()
  })
})

describe('GroupMark by model', () => {
  const terminal = renderToStaticMarkup(<GroupMark kind="model" model="Mystery-7" vendor="claude" />)

  it('an unknown model shows the terminal icon, not the app maker logo', () => {
    expect(terminal).toContain('lucide-terminal')
  })

  it('Gemini running inside Claude Code shows the Gemini logo', () => {
    const gemini = renderToStaticMarkup(<GroupMark kind="model" model="Gemini 4 Neon" vendor="claude" />)
    const claude = renderToStaticMarkup(<GroupMark kind="model" model="Opus 5" vendor="claude" />)
    expect(gemini).not.toContain('lucide-terminal')
    expect(gemini).not.toBe(claude)
  })
})
