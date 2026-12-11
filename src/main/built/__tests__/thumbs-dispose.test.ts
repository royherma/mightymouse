import { beforeEach, describe, expect, it, vi } from 'vitest'

type FakeWin = { destroy: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; isDestroyed: () => boolean; dead: boolean }

const wins: FakeWin[] = []
let loadURL: (url: string) => Promise<void> = async () => undefined

vi.mock('electron', () => ({
  BrowserWindow: vi.fn().mockImplementation(function (this: FakeWin) {
    this.dead = false
    this.destroy = vi.fn(() => {
      if (this.dead) throw new TypeError('Object has been destroyed')
      this.dead = true
    })
    this.close = vi.fn()
    this.isDestroyed = () => this.dead
    Object.assign(this, {
      loadURL: (url: string) => loadURL(url),
      on: () => undefined,
      webContents: {
        setWindowOpenHandler: () => undefined,
        session: { setPermissionRequestHandler: () => undefined },
        setAudioMuted: () => undefined,
        isLoading: () => true,
        capturePage: async () => ({ isEmpty: () => false, resize: () => ({ toPNG: () => Buffer.from('') }) })
      }
    })
    wins.push(this)
  })
}))
vi.mock('../../store/paths', () => ({ PATHS: { LINK_PREVIEWS: '/tmp/mm-thumbs-dispose-test' } }))
vi.mock('fs', () => ({ existsSync: () => false }))
vi.mock('fs/promises', () => ({
  mkdir: async () => undefined,
  stat: async () => ({ mtimeMs: 1 }),
  writeFile: async () => undefined
}))

const item = (id: string) => ({ id, file: `/tmp/${id}.html` }) as never

async function load(): Promise<typeof import('../thumbs')> {
  vi.resetModules()
  return import('../thumbs')
}

describe('built thumbnails capture window teardown', () => {
  beforeEach(() => {
    wins.length = 0
    loadURL = async () => undefined
  })

  it('destroys the hidden capture window once a batch finishes, so it cannot hold up Quit', async () => {
    const m = await load()
    const onChange = vi.fn()
    m.queueThumbs([item('a')], onChange)
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: 4000 })
    await vi.waitFor(() => expect(wins[0].destroy).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(wins[0].close).not.toHaveBeenCalled()
  })

  it('destroys a capture window whose page is stuck loading when Quit asks for it', async () => {
    loadURL = () => new Promise(() => undefined)
    const m = await load()
    m.queueThumbs([item('stuck')], vi.fn())
    await vi.waitFor(() => expect(wins).toHaveLength(1), { timeout: 1000 })

    m.disposeThumbWindow()

    expect(wins[0].destroy).toHaveBeenCalledTimes(1)
    expect(wins[0].isDestroyed()).toBe(true)
  })

  it('leaves a window already destroyed elsewhere alone, and is a no-op with no window', async () => {
    loadURL = () => new Promise(() => undefined)
    const m = await load()
    expect(() => m.disposeThumbWindow()).not.toThrow()

    m.queueThumbs([item('stuck')], vi.fn())
    await vi.waitFor(() => expect(wins).toHaveLength(1), { timeout: 1000 })
    wins[0].dead = true

    expect(() => m.disposeThumbWindow()).not.toThrow()
    expect(wins[0].destroy).not.toHaveBeenCalled()
  })

  it('opens a fresh capture window for the next batch after the last one was destroyed', async () => {
    const m = await load()
    const onChange = vi.fn()
    m.queueThumbs([item('a')], onChange)
    m.queueThumbs([item('b')], onChange)
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2), { timeout: 6000 })
    await vi.waitFor(() => expect(wins[1]?.destroy).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(wins).toHaveLength(2)
    expect(wins[0].isDestroyed()).toBe(true)
  })
})
