import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { deterministicTactileOptions } from '../../../shared/tactile-suggest'
import { DEFAULT_STEER_ZONES, applyChargeIntensity, useTactileCommand, type TactileCommandState } from '../tactile-mode'

const session = { label: 'proj', sessionId: 's-1', since: 1 } as AgentRelaySessionInfo
const reply = vi.fn<(ref: string, text: string) => Promise<{ ok: boolean }>>(async () => ({ ok: true }))
const [approve] = deterministicTactileOptions({ phase: 'permission_prompt', surface: 'grid' }).primary
const fix = { id: 'ai-0', label: 'Fix bug', sendText: 'Fix the hover bug.', chargeable: true }
const [faster, better] = DEFAULT_STEER_ZONES

beforeEach(() => {
  vi.useFakeTimers()
  reply.mockReset().mockResolvedValue({ ok: true })
  vi.stubGlobal('window', { api: { agentRelaySessionReply: reply }, setTimeout })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount(): TactileCommandState {
  let state: TactileCommandState | undefined
  const Probe = (): null => {
    state = useTactileCommand({ enabled: true, setEnabled: () => {}, shown: [session], cols: 1, paneKey: (s) => s.sessionId!, needsYou: () => false, onZoom: () => {} })
    return null
  }
  renderToStaticMarkup(<Probe />)
  return state!
}

describe('approving a permission sends only the approval', () => {
  it('when a steer is clicked on the ruler', () => {
    mount().fireAtLevel(approve, 3, undefined, faster)
    expect(reply.mock.calls).toEqual([['s-1', 'y']])
  })

  it('when the tile itself is pressed', () => {
    mount().startCharge(0, approve, undefined, faster)
    expect(reply.mock.calls).toEqual([['s-1', 'y']])
  })
})

it('a steer clicked on the ruler reaches a normal move', () => {
  mount().fireAtLevel(fix, 1, undefined, faster)
  expect(reply).toHaveBeenCalledOnce()
  expect(reply.mock.calls[0][1]).toMatch(/^Fix the hover bug\. .*10x faster.*smallest working cut first/)
})

describe('steer words edited by the user', () => {
  it('custom words on the zone still named Better are sent on hold', () => {
    const { text } = applyChargeIntensity(fix, 2, { ...better, suffix: 'Use Tailwind only.' })
    expect(text).toContain('Use Tailwind only.')
    const escalated = { ...fix, escalations: ['a.', 'b.', 'c.'] as [string, string, string] }
    expect(applyChargeIntensity(escalated, 2, { ...better, suffix: 'Use Tailwind only.' }).text).toBe('b. Use Tailwind only.')
  })

  it('words the user cleared from Faster do not come back', () => {
    const { text } = applyChargeIntensity(fix, 1, { ...faster, suffix: '' })
    expect(text).not.toContain(faster.suffix)
  })
})
