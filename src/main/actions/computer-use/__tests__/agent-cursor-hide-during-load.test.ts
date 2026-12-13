import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Sent = { channel: string; payload?: { x: number; y: number; label?: string } }

const h = vi.hoisted(() => ({
  windows: [] as Array<{
    sent: Sent[]
    shown: number
    loaded: (() => void) | null
    destroyed: boolean
  }>
}))

vi.mock('electron', () => {
  class BrowserWindow {
    state = { sent: [] as Sent[], shown: 0, loaded: null as (() => void) | null, destroyed: false }
    webContents = {
      once: (ev: string, cb: () => void): void => {
        if (ev === 'did-finish-load') this.state.loaded = cb
      },
      send: (channel: string, payload?: Sent['payload']): void =>
        void this.state.sent.push({ channel, payload })
    }
    constructor() {
      h.windows.push(this.state)
    }
    isDestroyed = (): boolean => this.state.destroyed
    isVisible = (): boolean => this.state.shown > 0
    showInactive = (): void => void this.state.shown++
    setIgnoreMouseEvents = (): void => {}
    setAlwaysOnTop = (): void => {}
    loadFile = (): void => {}
    loadURL = (): void => {}
    on = (): void => {}
    getBounds = (): { x: number; y: number; width: number; height: number } => ({
      x: 0,
      y: 0,
      width: 1512,
      height: 982
    })
    setBounds = (): void => {}
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } }
  return {
    BrowserWindow,
    ipcMain: { on: (): void => {} },
    screen: { getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display }
  }
})
vi.mock('../../../platform', () => ({ chrome: { showOnAllWorkspaces: (): void => {} } }))

type Cursor = typeof import('../agent-cursor')

async function load(): Promise<Cursor> {
  vi.resetModules()
  h.windows = []
  return import('../agent-cursor')
}

const shows = (w: (typeof h.windows)[number]): Sent[] =>
  w.sent.filter((s) => s.channel.toLowerCase().includes('show'))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('agent cursor hidden before the overlay finished loading', () => {
  it('a run that ends while the overlay is still loading never shows the cursor afterwards', async () => {
    const cursor = await load()
    cursor.showAgentCursor({ x: 300, y: 200, kind: 'click', label: 'Save' })
    cursor.hideAgentCursor()
    const [w] = h.windows
    w.loaded!()
    await vi.advanceTimersByTimeAsync(10_000)
    const last = w.sent.at(-1)
    expect(last?.channel === 'agent-cursor-show').toBe(false)
    expect(shows(w)).toEqual([])
  })
})
