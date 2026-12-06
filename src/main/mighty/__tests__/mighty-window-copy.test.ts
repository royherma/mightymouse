import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (...args: unknown[]) => void
type Area = { x: number; y: number; width: number; height: number }
type Display = { id: number; workArea: Area }

const h = vi.hoisted(() => ({
  windows: [] as Array<{
    opts: Record<string, unknown>
    crashed: boolean
    destroyed: boolean
    sent: unknown[][]
    loadedQuery: Record<string, string> | null
    handlers: Record<string, Handler>
  }>,
  displays: [] as Display[],
  primary: 0
}))

vi.mock('electron', () => {
  class FakeWindow {
    state: (typeof h.windows)[number]
    bounds: Area
    constructor(opts: Record<string, unknown>) {
      this.state = { opts, crashed: false, destroyed: false, sent: [], loadedQuery: null, handlers: {} }
      this.bounds = { x: opts.x as number, y: opts.y as number, width: opts.width as number, height: opts.height as number }
      h.windows.push(this.state)
    }
    webContents = {
      on: () => {},
      send: (...args: unknown[]) => {
        if (this.state.crashed) throw new Error('Render frame was disposed before WebFrameMain could be accessed')
        this.state.sent.push(args)
      },
      isCrashed: () => this.state.crashed,
      reload: () => {},
      setZoomLevel: () => {},
      getZoomLevel: () => 0
    }
    on(event: string, fn: Handler): void {
      this.state.handlers[event] = fn
    }
    once(event: string, fn: Handler): void {
      this.state.handlers[event] = fn
    }
    show(): void {}
    focus(): void {}
    getBounds(): Area {
      return this.bounds
    }
    isDestroyed(): boolean {
      return this.state.destroyed
    }
    destroy(): void {
      this.state.destroyed = true
      this.state.handlers['closed']?.()
    }
    loadURL(): void {}
    loadFile(_path: string, o: { query: Record<string, string> }): void {
      this.state.loadedQuery = o.query
    }
    static getAllWindows(): FakeWindow[] {
      return []
    }
  }
  const overlaps = (a: Area, b: Area): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  return {
    BrowserWindow: FakeWindow,
    nativeTheme: { themeSource: 'system' },
    screen: {
      getPrimaryDisplay: () => h.displays[h.primary],
      getAllDisplays: () => h.displays,
      getDisplayMatching: (b: Area) => h.displays.find((d) => overlaps(d.workArea, b)) ?? h.displays[h.primary]
    }
  }
})
vi.mock('../../platform', () => ({ chrome: { windowOptions: () => ({}) } }))
vi.mock('../../side-browser', () => ({ tabUnderCursor: () => null }))
vi.mock('../../store/prefs', () => ({
  PREFS: {
    getMightyWindowBounds: () => null,
    setMightyWindowBounds: () => {},
    getMightyName: () => 'MightyMouse',
    getMightyLastMode: () => null,
    getMightyLastCodeSession: () => null,
    getMightyZoomLevel: () => 0
  }
}))
vi.mock('../../store/settings', () => ({ SETTINGS: { advancedMode: () => true, darkMode: () => false, appTheme: () => 'light' } }))
vi.mock('../../settings-window', () => ({ showSettingsWindow: () => {} }))

const LAPTOP: Display = { id: 1, workArea: { x: 0, y: 25, width: 1512, height: 835 } }
const MONITOR: Display = { id: 2, workArea: { x: 1512, y: 0, width: 2560, height: 1415 } }

async function freshModule(): Promise<typeof import('../mighty-window')> {
  vi.resetModules()
  return import('../mighty-window')
}

const areaOf = (w: (typeof h.windows)[number]): Area => {
  const { x, y, width, height } = w.opts as Area
  return { x, y, width, height }
}

beforeEach(() => {
  h.windows = []
  h.displays = [LAPTOP, MONITOR]
  h.primary = 0
})

describe('New window opens on the other monitor', () => {
  it('lands on the monitor the main window is NOT on', async () => {
    const m = await freshModule()
    m.showMightyWindow()
    m.openMightyCopyWindow('proj-a')
    expect(areaOf(h.windows[1])).toEqual(MONITOR.workArea)
  })

  it('follows the main window when it sits on the second monitor', async () => {
    h.primary = 1
    const m = await freshModule()
    m.showMightyWindow()
    expect(areaOf(h.windows[0])).toEqual(MONITOR.workArea)
    m.openMightyCopyWindow('proj-a')
    expect(areaOf(h.windows[1])).toEqual(LAPTOP.workArea)
  })

  it('with one screen it fills that screen instead of going off-screen', async () => {
    h.displays = [LAPTOP]
    const m = await freshModule()
    m.showMightyWindow()
    m.openMightyCopyWindow()
    expect(areaOf(h.windows[1])).toEqual(LAPTOP.workArea)
  })

  it('with the main window closed it avoids the primary screen', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow()
    expect(areaOf(h.windows[0])).toEqual(MONITOR.workArea)
  })

  it('opens on the Code agents page of the asked project and takes the first click', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow('proj-a')
    expect(h.windows[0].loadedQuery).toMatchObject({ window: 'mighty', tab: 'code', codeTab: 'agents', agentTable: 'proj-a' })
    expect(h.windows[0].opts.acceptFirstMouse).toBe(true)
  })

  it('leaves agentTable out when no project is named', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow()
    expect(h.windows[0].loadedQuery).not.toHaveProperty('agentTable')
  })
})

describe('sendToMightyWindows keeps every window live', () => {
  it('reaches the main window and each copy', async () => {
    const m = await freshModule()
    m.showMightyWindow()
    m.openMightyCopyWindow('a')
    m.openMightyCopyWindow('b')
    m.sendToMightyWindows('agent-relay-status', { n: 1 })
    expect(h.windows.map((w) => w.sent)).toEqual([[['agent-relay-status', { n: 1 }]], [['agent-relay-status', { n: 1 }]], [['agent-relay-status', { n: 1 }]]])
  })

  it('reaches copies while the main window is closed', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow('a')
    m.sendToMightyWindows('agent-relay-status', 1)
    expect(h.windows[0].sent).toEqual([['agent-relay-status', 1]])
  })

  it('skips a copy that is destroyed but has not fired closed yet', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow('a')
    h.windows[0].destroyed = true
    expect(() => m.sendToMightyWindows('agent-relay-status', 1)).not.toThrow()
    expect(h.windows[0].sent).toEqual([])
  })

  it('a copy whose renderer crashed is skipped, so the main window and later receivers still get the update', async () => {
    const m = await freshModule()
    m.openMightyCopyWindow('a')
    m.openMightyCopyWindow('b')
    h.windows[0].crashed = true
    expect(() => m.sendToMightyWindows('agent-relay-status', 1)).not.toThrow()
    expect(h.windows[1].sent).toEqual([['agent-relay-status', 1]])
  })
})
