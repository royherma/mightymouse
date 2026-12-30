import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Bounds = { x: number; y: number; width: number; height: number }

const h = vi.hoisted(() => ({
  saved: null as Bounds | null,
  windows: [] as Array<{
    bounds: Bounds
    minimized: boolean
    maximized: boolean
    fullScreen: boolean
    destroyed: boolean
    emit: (event: string, ...args: unknown[]) => void
  }>
}))

vi.mock('electron', () => {
  class FakeWindow {
    bounds: Bounds
    minimized = false
    maximized = false
    fullScreen = false
    destroyed = false
    handlers: Record<string, Array<(...args: unknown[]) => void>> = {}
    webContents = { on: () => {}, send: () => {}, isCrashed: () => false }
    constructor(opts: Bounds) {
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height }
      h.windows.push(this)
    }
    on(event: string, fn: (...args: unknown[]) => void): void {
      ;(this.handlers[event] ??= []).push(fn)
    }
    emit(event: string, ...args: unknown[]): void {
      this.handlers[event]?.forEach((fn) => fn(...args))
    }
    getBounds(): Bounds {
      if (this.destroyed) throw new Error('Object has been destroyed')
      return this.bounds
    }
    isMinimized = (): boolean => this.minimized
    isMaximized = (): boolean => this.maximized
    isFullScreen = (): boolean => this.fullScreen
    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => true
    show = vi.fn()
    hide = vi.fn()
    focus = vi.fn()
    loadURL = vi.fn()
    loadFile = vi.fn()
  }
  const area = { x: 0, y: 0, width: 1512, height: 860 }
  return {
    BrowserWindow: FakeWindow,
    screen: { getPrimaryDisplay: () => ({ workArea: area }), getAllDisplays: () => [{ workArea: area }] }
  }
})
vi.mock('../../platform', () => ({ chrome: { windowOptions: () => ({}) } }))
vi.mock('../../side-browser', () => ({ tabUnderCursor: () => null }))
vi.mock('../../store/prefs', () => ({
  PREFS: {
    getMightyWindowBounds: () => h.saved,
    setMightyWindowBounds: (b: Bounds) => {
      h.saved = { ...b }
    },
    getMightyName: () => 'MightyMouse',
    getMightyLastMode: () => null,
    getMightyLastCodeSession: () => null,
    getMightyZoomLevel: () => 0
  }
}))
vi.mock('../../store/settings', () => ({ SETTINGS: { advancedMode: () => true, darkMode: () => false, appTheme: () => 'light' } }))
vi.mock('../../settings-window', () => ({ showSettingsWindow: () => {} }))

const FULL = { x: 0, y: 0, width: 1512, height: 860 }
const SMALL = { x: 100, y: 80, width: 900, height: 600 }

async function launch(): Promise<(typeof h.windows)[number]> {
  vi.resetModules()
  const { showMightyWindow } = await import('../mighty-window')
  showMightyWindow()
  return h.windows[h.windows.length - 1]
}

beforeEach(() => {
  h.saved = null
  h.windows = []
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Mighty window size and place across restarts', () => {
  it('a maximized window reopens at the maximized size', async () => {
    h.saved = SMALL
    const win = await launch()
    expect(win.bounds).toEqual(SMALL)
    win.maximized = true
    win.bounds = FULL
    win.emit('maximize')
    expect((await launch()).bounds).toEqual(FULL)
  })

  it('a move made by code, which never fires "moved", is still remembered once it settles', async () => {
    const win = await launch()
    win.bounds = { ...SMALL, x: 40 }
    win.emit('move')
    win.bounds = SMALL
    win.emit('resize')
    await vi.runAllTimersAsync()
    expect((await launch()).bounds).toEqual(SMALL)
  })

  it('full screen and minimized sizes never replace the remembered one', async () => {
    h.saved = SMALL
    const win = await launch()
    win.bounds = { x: 0, y: 0, width: 1512, height: 982 }
    win.fullScreen = true
    win.emit('resize')
    await vi.runAllTimersAsync()
    win.emit('close', { preventDefault: () => {} })
    win.fullScreen = false
    win.minimized = true
    win.emit('resized')
    expect(h.saved).toEqual(SMALL)
  })

  it('a window closed before a pending save lands does not throw or save', async () => {
    h.saved = SMALL
    const win = await launch()
    win.bounds = FULL
    win.emit('resize')
    win.destroyed = true
    win.emit('closed')
    await vi.runAllTimersAsync()
    expect(h.saved).toEqual(SMALL)
  })
})
