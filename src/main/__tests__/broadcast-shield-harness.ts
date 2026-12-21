import { EventEmitter } from 'node:events'
import { vi } from 'vitest'

export interface FakeRect {
  text: string
  x: number
  y: number
  w: number
  h: number
}

export interface MenuItem {
  label?: string
  enabled?: boolean
  checked?: boolean
  click?: () => void
  submenu?: MenuItem[]
}

type Listener = (...args: never[]) => void

class FakeWebContents {
  listeners = new Map<string, Listener[]>()
  scripts: string[] = []
  on(event: string, fn: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  }
  once(event: string, fn: Listener): void {
    this.on(event, fn)
  }
  fire(event: string, ...args: unknown[]): void {
    for (const fn of this.listeners.get(event) ?? []) fn(...(args as never[]))
  }
  async executeJavaScript(code: string): Promise<void> {
    this.scripts.push(code)
  }
}

export class FakeWindow {
  static getAllWindows(): FakeWindow[] {
    return []
  }
  webContents = new FakeWebContents()
  destroyed = false
  bounds: { x: number; y: number; width: number; height: number }
  constructor(opts: { x: number; y: number; width: number; height: number }) {
    this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height }
    world.windows.push(this)
  }
  getBounds(): FakeWindow['bounds'] {
    return this.bounds
  }
  setBounds(b: FakeWindow['bounds']): void {
    this.bounds = b
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  destroy(): void {
    this.destroyed = true
  }
  on(): void {}
  setAlwaysOnTop(): void {}
  setIgnoreMouseEvents(): void {}
  async loadURL(): Promise<void> {
    this.webContents.fire('did-finish-load')
  }
}

export const DAEMON_BIN = '/fake/mm-shield'
export const CHROME = 'com.google.Chrome'

interface World {
  windows: FakeWindow[]
  displays: { id: number; label: string; bounds: FakeWindow['bounds']; size: unknown }[]
  frontBundle: string
  url: string
  menu: MenuItem[]
  daemon: (EventEmitter & { stdout: EventEmitter }) | null
}

// On globalThis because vi.resetModules gives the mocks their own copy of this file.
const slot = globalThis as { __shieldWorld?: World }
export const world: World = (slot.__shieldWorld ??= {
  windows: [],
  displays: [],
  frontBundle: '',
  url: '',
  menu: [],
  daemon: null
})

export function display(id: number): World['displays'][number] {
  const bounds = { x: (id - 1) * 1000, y: 0, width: 1000, height: 800 }
  return { id, label: `Screen ${id}`, bounds, size: { width: 1000, height: 800 } }
}

export const electronMock = {
  app: { getAppPath: () => '/fake/app' },
  BrowserWindow: FakeWindow,
  clipboard: { writeText: vi.fn() },
  shell: { openExternal: vi.fn() },
  Menu: {
    buildFromTemplate: (template: MenuItem[]) => {
      world.menu = template
      return { popup: (): void => {} }
    }
  },
  nativeImage: {
    createFromPath: () => ({
      getSize: () => ({ width: 1000, height: 800 }),
      crop: () => ({ toDataURL: () => 'data:,' })
    })
  },
  screen: {
    getAllDisplays: () => world.displays,
    getPrimaryDisplay: () => world.displays[0]
  }
}

export const childProcessMock = {
  spawn: () => {
    const proc = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin: { write: vi.fn(), end: vi.fn() },
      kill: vi.fn()
    })
    world.daemon = proc
    return proc
  },
  execFile: (
    _bin: string,
    _args: string[],
    _opts: unknown,
    cb: (err: Error | null, stdout: string) => void
  ) => cb(null, `${world.url}\n`)
}

export const platformMock = {
  chrome: { showOnAllWorkspaces: (): void => {} },
  context: { currentForeignFrontmostBundleId: () => world.frontBundle },
  helpers: { resolve: (name: string) => `/fake/${name}` },
  input: { captureScreenWithoutUs: vi.fn() }
}

export function row(text: string, y: number): FakeRect {
  return { text, x: 100, y, w: text.length * 8, h: 14 }
}

export function frame(displayId: number, rects: FakeRect[]): void {
  emit({ displayId, imgPath: '/fake/frame.jpg', ms: 5, rects })
}

/** What the native daemon sends when the screen looks the same as last time. */
export function unchangedFrame(displayId: number): void {
  emit({ displayId, skipped: true, ms: 1 })
}

function emit(obj: unknown): void {
  world.daemon?.stdout.emit('data', Buffer.from(`${JSON.stringify(obj)}\n`))
}

function windowsFor(displayId: number): { overlay: FakeWindow; pill: FakeWindow } {
  const d = world.displays.find((x) => x.id === displayId)!
  const live = world.windows.filter((w) => !w.destroyed && w.bounds.x >= d.bounds.x && w.bounds.x < d.bounds.x + 1000)
  return {
    overlay: live.find((w) => w.bounds.width === 1000)!,
    pill: live.find((w) => w.bounds.width !== 1000)!
  }
}

const SET_BOXES = 'window.__mmSetShieldBoxes('

export function boxesOn(displayId: number): { x: number; y: number; w: number; h: number; fake?: string }[] {
  const last = windowsFor(displayId).overlay.webContents.scripts.filter((s) => s.startsWith(SET_BOXES)).at(-1)
  return last ? JSON.parse(last.slice(SET_BOXES.length, -1)) : []
}

export function openPillMenu(displayId: number): MenuItem[] {
  windowsFor(displayId).pill.webContents.fire(
    'page-title-updated',
    { preventDefault: () => {} },
    'mm-shield-action:menu:1'
  )
  return world.menu
}

export function menuItem(displayId: number, match: string): MenuItem {
  const found = openPillMenu(displayId).find((i) => i.label?.includes(match))
  if (!found) throw new Error(`no menu item containing "${match}": ${world.menu.map((i) => i.label).join(' | ')}`)
  return found
}

export function resetWorld(displayCount = 1): void {
  world.windows = []
  world.displays = Array.from({ length: displayCount }, (_, i) => display(i + 1))
  world.frontBundle = ''
  world.url = ''
  world.menu = []
  world.daemon = null
}
