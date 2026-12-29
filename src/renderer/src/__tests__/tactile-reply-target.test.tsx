import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { useTactileCommand, type TactileCommandState } from '../tactile-mode'

it('a tap goes to the hovered agent when two agents share a folder label', () => {
  const reply = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { api: { agentRelaySessionReply: reply }, setTimeout: () => 0 })
  const shown = ['s-1', 's-2'].map((sessionId) => ({ label: 'proj', sessionId, since: 1 }) as AgentRelaySessionInfo)
  let state: TactileCommandState | undefined
  const Probe = (): null => {
    state = useTactileCommand({ enabled: true, setEnabled: () => {}, shown, cols: 2, paneKey: (s) => s.sessionId!, needsYou: () => false, onZoom: () => {} })
    return null
  }
  renderToStaticMarkup(<Probe />)
  state!.startCharge(0, { id: 'perm-yes', label: 'Approve once', sendText: 'y', chargeable: false })
  expect(reply).toHaveBeenCalledWith('s-1', 'y')
})
