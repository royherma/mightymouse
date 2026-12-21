import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, built: 0, hidden: 0 }))

vi.mock('electron', () => {
  class FakeWindow {
    private visible = false
    webContents = {
      once: vi.fn(),
      on: vi.fn(),
      send: vi.fn(),
      focus: vi.fn(),
      isLoading: () => true
    }
    constructor() {
      h.built++
    }
    setAlwaysOnTop = vi.fn()
    on = vi.fn()
    loadFile = vi.fn()
    loadURL = vi.fn()
    isDestroyed(): boolean {
      return false
    }
    isVisible(): boolean {
      return this.visible
    }
    hide(): void {
      this.visible = false
    }
    showInactive(): void {
      this.visible = true
    }
  }
  const area = { x: 0, y: 0, width: 1440, height: 900 }
  return {
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => ({ workArea: area })
    }
  }
})
vi.mock('../platform', () => ({
  chrome: { windowOptions: () => ({}), showOnAllWorkspaces: () => {} }
}))
vi.mock('../panel-window', () => ({ hideHandingBack: () => void h.hidden++ }))
vi.mock('../store/settings', () => ({
  SETTINGS: {
    get: () => h.settings,
    set: (patch: Record<string, unknown>) => void Object.assign(h.settings, patch)
  }
}))
vi.mock('../reply-focus', () => ({ focusOrder: () => [] }))

const aim = (): { ref: string; order: string[] } => ({ ref: 'x', order: [] })

async function launch(): Promise<typeof import('../reply-window')> {
  vi.resetModules()
  return import('../reply-window')
}

beforeEach(() => {
  h.settings = {}
  h.built = 0
  h.hidden = 0
})

describe('the floating reply window after I close it', () => {
  it('opens over a browser when I never closed it', async () => {
    const reply = await launch()
    reply.followFrontApp(true, aim)
    expect(h.built).toBe(1)
  })

  it('stays closed when I go back to a browser after the app restarts', async () => {
    const before = await launch()
    before.followFrontApp(true, aim)
    before.hideReplyWindow()
    expect(h.hidden).toBe(1)

    const after = await launch()
    h.built = 0
    after.followFrontApp(true, aim)
    expect(h.built).toBe(0)
  })

  it('comes back over the browser once the hotkey opens it again', async () => {
    const reply = await launch()
    reply.hideReplyWindow()
    reply.showReplyWindow('x')
    await vi.waitFor(() => expect(h.settings.replyWindowDismissed).toBe(false))

    const after = await launch()
    h.built = 0
    after.followFrontApp(true, aim)
    expect(h.built).toBe(1)
  })
})
