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
      send: (channel: string, payload?: Sent['payload']): void => void this.state.sent.push({ channel, payload })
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
    getBounds = (): { x: number; y: number; width: number; height: number } => ({ x: 0, y: 0, width: 1512, height: 982 })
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

const shows = (w: (typeof h.windows)[number]): Sent[] => w.sent.filter((s) => s.channel.toLowerCase().includes('show'))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('agent cursor overlay first show', () => {
  it('holds the first target until the page has loaded and React has had time to subscribe', async () => {
    const cursor = await load()
    cursor.showAgentCursor({ x: 300, y: 200, kind: 'click', label: 'Save' })
    const [w] = h.windows
    expect(shows(w)).toHaveLength(0)
    expect(w.shown).toBe(0)

    w.loaded!()
    await vi.advanceTimersByTimeAsync(149)
    expect(shows(w)).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(w.shown).toBe(1)
    expect(shows(w).map((s) => s.payload?.label)).toEqual(['Save'])
  })

  it('targets sent while loading collapse to the latest one, then later targets go straight through', async () => {
    const cursor = await load()
    cursor.showAgentCursor({ x: 10, y: 10, kind: 'look', label: 'first' })
    cursor.showAgentCursor({ x: 20, y: 20, kind: 'look', label: 'second' })
    expect(h.windows).toHaveLength(1)
    const [w] = h.windows
    w.loaded!()
    await vi.advanceTimersByTimeAsync(150)
    expect(shows(w).map((s) => s.payload?.label)).toEqual(['second'])

    cursor.showAgentCursor({ x: 30, y: 30, kind: 'look', label: 'third' })
    expect(shows(w).map((s) => s.payload?.label)).toEqual(['second', 'third'])
    expect(h.windows).toHaveLength(1)
  })

  it('a window closed during the 150ms wait sends nothing', async () => {
    const cursor = await load()
    cursor.showAgentCursor({ x: 10, y: 10, kind: 'look', label: 'gone' })
    const [w] = h.windows
    w.loaded!()
    w.destroyed = true
    await vi.advanceTimersByTimeAsync(150)
    expect(w.sent).toHaveLength(0)
    expect(w.shown).toBe(0)
  })
})
