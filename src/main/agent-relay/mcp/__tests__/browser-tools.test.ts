import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  queued: [] as string[],
  pressed: [] as string[],
  chosen: [] as string[],
  keys: [] as string[],
  untaken: false,
  accept: false,
  dialog: null as { type: string; message: string } | null,
  controls: [] as { ref: string; label: string; disabled?: boolean }[],
  afterPress: null as { ref: string; label: string }[] | null,
  wc: {
    isLoading: () => false,
    getURL: () => 'https://shop.example/cart',
    getTitle: () => 'Cart',
    executeJavaScript: async () => 'page text'
  }
}))

vi.mock('electron', () => ({
  screen: {},
  shell: {},
  app: { getPath: () => '/tmp', isPackaged: false }
}))
vi.mock('../../../side-browser', () => ({
  queueAgentUrl: (u: string) => h.queued.push(u),
  agentUrlQueuedAt: () => 0,
  agentUrlWaiting: () => h.untaken,
  tabOpenedSince: () => null,
  currentTab: () => h.wc,
  agentStep: async () => true
}))
vi.mock('../../../mighty/mighty-window', () => ({
  getMightyWindow: () => null,
  showMightyWindow: () => {}
}))
vi.mock('../../../browser-task/page-driver', () => ({
  readPage: async () => ({
    controls: h.pressed.length && h.afterPress ? h.afterPress : h.controls
  }),
  pressControl: async (_wc: unknown, ref: string) => (h.pressed.push(ref), true),
  chooseOption: async (
    _wc: unknown,
    ref: string,
    value: string
  ): Promise<{ ref: string; ok: true; value: string }> => {
    h.chosen.push(`${ref}=${value}`)
    return { ref, ok: true, value }
  },
  pressKey: async (_wc: unknown, key: string): Promise<boolean> => {
    h.keys.push(key)
    return key !== 'nonsense'
  },
  focusRef: async () => true,
  lastCover: async () => null,
  answerDialogsWith: (_wc: unknown, accept: boolean): void => {
    h.accept = accept
  },
  takeDialog: (): { type: string; message: string; accepted: boolean } | null =>
    h.dialog ? { ...h.dialog, accepted: h.accept } : null,
  flashRef: () => {},
  sweepPage: async () => {},
  controlLine: (c: { ref: string; label: string }) => `${c.ref}. ${c.label}`
}))

const { BROWSER_HANDLERS } = await import('../browser-tools')

const run = (
  name: string,
  args: Record<string, unknown>
): ReturnType<(typeof BROWSER_HANDLERS)[string]['run']> =>
  BROWSER_HANDLERS[name].run(args as never, {} as never)

beforeEach(() => {
  h.queued.length = 0
  h.pressed.length = 0
  h.chosen.length = 0
  h.keys.length = 0
  h.untaken = false
  h.accept = false
  h.dialog = null
  h.controls = []
  h.afterPress = null
})

describe('browser_open', () => {
  it('adds https to a bare host and queues it', async () => {
    const r = await run('browser_open', { url: 'example.com/docs' })
    expect(r.isError).toBe(false)
    expect(h.queued).toEqual(['https://example.com/docs'])
  })

  it('says plainly when no chat took the page, instead of claiming it opened', async () => {
    h.untaken = true
    const r = await run('browser_open', { url: 'example.com' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/did not open/)
  })

  it('refuses anything that is not http or https', async () => {
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.example/']) {
      const r = await run('browser_open', { url })
      expect(r.isError, url).toBe(true)
    }
    expect(h.queued).toEqual([])
  })
})

describe('browser_press', () => {
  it('clicks an ordinary control by its number', async () => {
    h.controls = [{ ref: '3', label: 'Next page' }]
    const r = await run('browser_press', { ref: '3' })
    expect(r.isError).toBe(false)
    expect(h.pressed).toEqual(['3'])
  }, 10_000)

  it('refuses pay, delete and submit buttons and leaves them to the user', async () => {
    h.controls = [
      { ref: '1', label: 'Pay $40' },
      { ref: '2', label: 'Delete account' },
      { ref: '3', label: 'Submit' },
      { ref: '4', label: 'Send' }
    ]
    for (const ref of ['1', '2', '3', '4']) {
      const r = await run('browser_press', { ref })
      expect(r.isError, ref).toBe(true)
    }
    expect(h.pressed).toEqual([])
  })

  it('presses Comment and Send when the user asked, never Pay or Delete', async () => {
    h.controls = [
      { ref: '1', label: 'Pay $40' },
      { ref: '2', label: 'Delete account' },
      { ref: '3', label: 'Comment' },
      { ref: '4', label: 'Send' }
    ]
    for (const ref of ['1', '2', '3', '4']) await run('browser_press', { ref, user_asked: true })
    expect(h.pressed).toEqual(['3', '4'])
  }, 20_000)

  it('refuses a pay button whose label does not start with the pay word', async () => {
    h.controls = [{ ref: '1', label: 'Complete purchase' }]
    await run('browser_press', { ref: '1' })
    expect(h.pressed).toEqual([])
  }, 10_000)

  it('says so when the number is not on the page', async () => {
    const r = await run('browser_press', { ref: '99' })
    expect(r.isError).toBe(true)
    expect(h.pressed).toEqual([])
  })
})

describe('page dialogs', () => {
  it('answers Cancel by default and says how to answer OK', async () => {
    h.controls = [{ ref: '1', label: 'Archive item' }]
    h.dialog = { type: 'confirm', message: 'Sure?' }
    const r = await run('browser_press', { ref: '1' })
    expect(r.content[0].text).toMatch(/answered Cancel.*confirm: true/)
    const ok = await run('browser_press', { ref: '1', confirm: true })
    expect(ok.content[0].text).toMatch(/answered OK/)
  }, 10_000)
})

describe('loop guard', () => {
  it('stops the third identical click that changed nothing', async () => {
    h.controls = [{ ref: '1', label: 'Next' }]
    const outs = []
    for (let i = 0; i < 3; i++)
      outs.push(await run('browser_press', { ref: '1', sessionId: 'loop-test' }))
    expect(h.pressed).toEqual(['1', '1'])
    expect(outs[2].isError).toBe(true)
    expect(outs[2].content[0].text).toMatch(/3 times/)
  }, 20_000)
})

describe('safety words', () => {
  it('lets harmless look-alikes through and still refuses money and delete', async () => {
    h.controls = [
      { ref: '1', label: 'Sort order' },
      { ref: '2', label: 'Remove filter' },
      { ref: '3', label: 'Payment methods' },
      { ref: '4', label: 'Order history' },
      { ref: '5', label: 'Place order' },
      { ref: '6', label: 'Delete account' },
      { ref: '7', label: 'Pay now' }
    ]
    for (const ref of ['1', '2', '3', '4', '5', '6', '7']) await run('browser_press', { ref })
    expect(h.pressed).toEqual(['1', '2', '3', '4'])
  }, 20_000)
})

describe('after a click', () => {
  it('lists the options a dropdown opened, so the agent can pick one without another read', async () => {
    h.controls = [{ ref: '1', label: 'Choose project' }]
    h.afterPress = [
      { ref: '1', label: 'Choose project' },
      { ref: '2', label: 'Add new project' }
    ]
    const r = await run('browser_press', { ref: '1' })
    expect(r.isError).toBe(false)
    expect(r.content[0].text).toContain('Add new project')
    expect(r.content[0].text).not.toContain('1. Choose project')
  }, 10_000)

  it('refuses a disabled button and says why', async () => {
    h.controls = [{ ref: '1', label: 'Continue', disabled: true }]
    const r = await run('browser_press', { ref: '1' })
    expect(r.isError).toBe(true)
    expect(h.pressed).toEqual([])
  })
})

describe('browser_select and browser_key', () => {
  it('picks an option by its number', async () => {
    h.controls = [{ ref: '4', label: 'Country' }]
    const r = await run('browser_select', { ref: '4', option: 'Thailand' })
    expect(r.isError).toBe(false)
    expect(h.chosen).toEqual(['4=Thailand'])
  })

  it('presses a named key and rejects an unknown one', async () => {
    h.controls = [{ ref: '2', label: 'Search' }]
    expect((await run('browser_key', { key: 'Enter', ref: '2' })).isError).toBe(false)
    expect((await run('browser_key', { key: 'nonsense' })).isError).toBe(true)
    expect(h.keys).toEqual(['Enter', 'nonsense'])
  }, 10_000)
})
