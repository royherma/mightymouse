import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { DRAFT_OPTION_ID, clearTactileDraft, getTactileDraft, setTactileDraft } from '../tactile-draft'
import { useTactileCommand, type TactileCommandState } from '../tactile-mode'

const session = { label: 'proj', sessionId: 's-1', since: 1 } as AgentRelaySessionInfo
const keys = vi.fn<(ref: string, steps: unknown[]) => Promise<boolean>>(async () => true)
const reply = vi.fn<(ref: string, text: string) => Promise<{ ok: boolean }>>(async () => ({ ok: true }))
const steer = { emoji: '✂️', label: 'Minimal', suffix: 'Keep it minimal.' }

beforeEach(() => {
  vi.useFakeTimers()
  keys.mockReset().mockResolvedValue(true)
  reply.mockReset().mockResolvedValue({ ok: true })
  vi.stubGlobal('window', { api: { agentRelaySessionReply: reply, agentRelaySessionKeys: keys }, setTimeout })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => {
  clearTactileDraft('s-1')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function sendDraft(withSteer?: typeof steer): Promise<void> {
  let state: TactileCommandState | undefined
  const Probe = (): null => {
    state = useTactileCommand({ enabled: true, setEnabled: () => {}, shown: [session], cols: 1, paneKey: (s) => s.sessionId!, needsYou: () => false, onZoom: () => {} })
    return null
  }
  renderToStaticMarkup(<Probe />)
  const [opt] = state!.visibleOptions
  expect(opt.id).toBe(DRAFT_OPTION_ID)
  state!.startCharge(0, opt, undefined, withSteer)
  if (withSteer) vi.advanceTimersByTime(1000)
  state!.releaseCharge()
  await vi.runAllTimersAsync()
}

it('text already typed in the terminal is submitted with Enter, not typed a second time', async () => {
  setTactileDraft('s-1', { text: 'fix the header', source: 'terminal' })
  await sendDraft()
  expect(keys.mock.calls).toEqual([['s-1', [{ key: 'Enter' }]]])
  expect(reply).not.toHaveBeenCalled()
})

it('a steer is added at the end of the terminal line before Enter', async () => {
  setTactileDraft('s-1', { text: 'fix the header', source: 'terminal' })
  await sendDraft(steer)
  expect(keys.mock.calls).toEqual([
    ['s-1', [{ key: 'C-e' }, { paste: ' Keep it minimal.' }]],
    ['s-1', [{ key: 'Enter' }]]
  ])
})

it('Enter is never pressed when adding the steer failed', async () => {
  keys.mockResolvedValue(false)
  setTactileDraft('s-1', { text: 'fix the header', source: 'terminal' })
  await sendDraft(steer)
  expect(keys.mock.calls.flatMap(([, steps]) => steps)).not.toContainEqual({ key: 'Enter' })
})

it('a reply box draft is sent whole and emptied once it lands', async () => {
  const clear = vi.fn()
  setTactileDraft('s-1', { text: 'fix the header', source: 'composer', clear })
  await sendDraft(steer)
  expect(reply.mock.calls).toEqual([['s-1', 'fix the header Keep it minimal.']])
  expect(clear).toHaveBeenCalledOnce()
  expect(getTactileDraft(session)).toBeNull()
})

it('a reply box draft that fails to send is kept', async () => {
  reply.mockResolvedValue({ ok: false })
  const clear = vi.fn()
  setTactileDraft('s-1', { text: 'fix the header', source: 'composer', clear })
  await sendDraft()
  expect(clear).not.toHaveBeenCalled()
  expect(getTactileDraft(session)?.text).toBe('fix the header')
})
