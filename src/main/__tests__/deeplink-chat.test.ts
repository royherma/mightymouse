import { describe, it, expect, vi, beforeEach } from 'vitest'

const H = vi.hoisted(() => ({ showMightyWindow: vi.fn(), showAgentInCodeTab: vi.fn() }))

vi.mock('electron', () => ({
  app: { dock: { show: vi.fn(async () => {}), hide: vi.fn(), isVisible: vi.fn(() => false) }, setActivationPolicy: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../settings-window', () => ({ showSettingsWindow: vi.fn() }))
vi.mock('../billing', () => ({ broadcastBalance: vi.fn(async () => {}) }))
vi.mock('../upgrade-window', () => ({ focusUpgradeWindow: vi.fn(() => false) }))
vi.mock('../canvas-window', () => ({ showCanvasWindow: vi.fn() }))
vi.mock('../mighty/mighty-window', () => ({ getMightyWindow: () => null, showAgentInCodeTab: H.showAgentInCodeTab, showMightyWindow: H.showMightyWindow }))
vi.mock('../side-browser', () => ({ queueAgentUrl: vi.fn() }))
vi.mock('../browser-task/shared-mods', () => ({ modLinkUrl: (id: string) => `mod/${id}` }))

import { parseDeepLink, handleDeepLink } from '../deeplink'
import { CONFIG } from '../../shared/config'

const SCHEME = CONFIG.PROTOCOL_SCHEME

describe('parseDeepLink: chat links', () => {
  it('opens one chat by its session id', () => {
    expect(parseDeepLink(`${SCHEME}://chat?session=s-123`)).toEqual({ kind: 'chat', session: 's-123' })
  })

  it('a bare or blank session opens the chat window with nothing picked', () => {
    expect(parseDeepLink(`${SCHEME}://chat`)).toEqual({ kind: 'chat', session: undefined })
    expect(parseDeepLink(`${SCHEME}://chat?session=%20%20`)).toEqual({ kind: 'chat', session: undefined })
  })

  it('a chat link under another scheme is not ours', () => {
    expect(parseDeepLink('https://chat?session=s-123')).toEqual({ kind: 'unknown' })
  })
})

describe('parseDeepLink: the Copy link an agent detail hands out', () => {
  it('round-trips a session id through encodeURIComponent', () => {
    const id = 'a1b2c3d4-0000-4000-8000-000000000001'
    expect(parseDeepLink(`${SCHEME}://code?session=${encodeURIComponent(id)}`)).toEqual({ kind: 'code', session: id })
  })
})

describe('handleDeepLink: chat', () => {
  beforeEach(() => {
    H.showMightyWindow.mockClear()
    H.showAgentInCodeTab.mockClear()
  })

  it('shows the chat window on the linked session, not the Code tab', async () => {
    await handleDeepLink(`${SCHEME}://chat?session=s-9`)
    expect(H.showMightyWindow).toHaveBeenCalledWith(false, 's-9')
    expect(H.showAgentInCodeTab).not.toHaveBeenCalled()
  })
})
