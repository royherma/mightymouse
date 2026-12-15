import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ paths: { SESSION_EMOJIS: '', TMP: '' }, count: 3, reply: '', prompts: [] as string[] }))
vi.mock('../../store/paths', () => ({ PATHS: H.paths }))
vi.mock('../../store/prefs', () => ({ PREFS: { getConversationEmojis: () => H.count, getBackend: () => 'claude' } }))
vi.mock('../../backend/runner', () => ({
  runBackend: async (o: { userPrompt: string; onDone: (text: string) => void }) => {
    H.prompts.push(o.userPrompt)
    o.onDone(H.reply)
  }
}))

type Emojis = typeof import('../session-emojis')
let e: Emojis
let dir = ''
const updated = vi.fn()
const open = async (): Promise<void> => {
  vi.resetModules()
  e = await import('../session-emojis')
}
const ask = async (...keys: string[]): Promise<void> => {
  e.queueSessionEmojis(keys.map((key) => ({ key, title: `Title ${key}` })), updated)
  await vi.advanceTimersByTimeAsync(1_000)
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mm-emoji-'))
  H.paths.SESSION_EMOJIS = join(dir, 'e.json')
  Object.assign(H, { count: 3, reply: '', prompts: [] })
  updated.mockReset()
  vi.useFakeTimers()
  await open()
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true })
})

describe('emojis for each conversation', () => {
  it('each conversation gets its own answer, saved so a restart does not ask again', async () => {
    H.reply = 'Sure!\n```json\n{"2":"🐛 🔐 ⚡","1":"🎨🔧📱🚀"}\n```'
    await ask('a', 'b')
    expect([e.cachedSessionEmojis('a'), e.cachedSessionEmojis('b')]).toEqual(['🎨🔧📱', '🐛🔐⚡'])
    await open()
    await ask('a', 'b')
    expect(H.prompts).toHaveLength(1)
    expect(e.cachedSessionEmojis('b')).toBe('🐛🔐⚡')
  })

  it('shows as many as I chose, without cutting a joined emoji in half', async () => {
    H.reply = '{"1":"👩‍💻🇹🇭❤️🔧🚀"}'
    await ask('a')
    expect(e.cachedSessionEmojis('a', 1)).toBe('👩‍💻')
    expect(e.cachedSessionEmojis('a', 2)).toBe('👩‍💻❤️')
    expect(e.cachedSessionEmojis('a', 0)).toBeUndefined()
  })

  it('a useless answer is not asked for again on every screen update, only after five minutes', async () => {
    H.reply = '{"1":"no idea 1 2 3"}'
    for (let i = 0; i < 10; i++) await ask('a')
    expect(H.prompts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    H.reply = '{"1":"🎨🔧📱"}'
    await ask('a')
    expect(e.cachedSessionEmojis('a')).toBe('🎨🔧📱')
  })

  it('asks nothing while the setting is off', async () => {
    H.count = 0
    await ask('a')
    expect(H.prompts).toEqual([])
  })

  it('asking for new ones replaces the old ones', async () => {
    H.reply = '{"1":"🎨🔧📱"}'
    await ask('a')
    H.reply = '{"1":"🐛🔐⚡"}'
    e.refreshSessionEmojis({ key: 'a', title: 'Title a' }, updated)
    expect(e.cachedSessionEmojis('a')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(e.cachedSessionEmojis('a')).toBe('🐛🔐⚡')
  })

  it('more than one batch is still fully answered', async () => {
    H.reply = JSON.stringify(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, '🎨🔧📱'])))
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}`)
    await ask(...keys)
    expect(keys.filter((k) => !e.cachedSessionEmojis(k))).toEqual([])
    expect(H.prompts).toHaveLength(2)
  })

  it.each(['{', '[]', '{"a":null,"b":{"emojis":7},"c":{"emojis":"🎨🔧📱"}}'])('a damaged file (%s) keeps only what is readable', async (raw) => {
    writeFileSync(H.paths.SESSION_EMOJIS, raw)
    await open()
    expect([e.cachedSessionEmojis('a'), e.cachedSessionEmojis('b'), e.cachedSessionEmojis('c')]).toEqual([undefined, undefined, raw.includes('"c"') ? '🎨🔧📱' : undefined])
  })
})
