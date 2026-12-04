import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ root: '' }))

vi.mock('electron', () => {
  const stub: Record<string, unknown> = new Proxy({}, { get: () => () => stub })
  return { default: stub, nativeImage: stub, app: { getPath: () => '/tmp', isPackaged: false, on: () => {}, getVersion: () => '0' }, ipcMain: { handle: () => {}, on: () => {} }, BrowserWindow: class {}, screen: stub, shell: stub, systemPreferences: stub, nativeTheme: stub, Menu: stub, Tray: class {}, clipboard: stub, globalShortcut: stub, powerMonitor: stub, Notification: class {} }
})
vi.mock('../../phone-remote/server', () => ({ sendToPhone: () => {} }))
vi.mock('../../store/mighty', () => ({ onProjectsWritten: () => {}, MIGHTY: {} }))
vi.mock('../../store/paths', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../store/paths')>()
  return { ...real, PATHS: new Proxy(real.PATHS, { get: (t, k) => (k === 'ROOT' ? h.root : t[k as keyof typeof t]) }) }
})

h.root = mkdtempSync(join(tmpdir(), 'mm-model-prefs-'))
const { modelEfforts, modelFavorites, setModelEffort, setModelFavorite } = await import('../phone-remote-chat')

const file = (): string => join(h.root, 'phone-model-prefs.json')
const saved = (): unknown => JSON.parse(readFileSync(file(), 'utf-8'))

beforeEach(() => writeFileSync(file(), '{}'))

describe('phone model favorites', () => {
  it('starring adds once, at the end, and unstarring removes it', () => {
    setModelFavorite('code', 'claude:opus', true)
    setModelFavorite('code', 'codex:gpt-5.5', true)
    setModelFavorite('code', 'claude:opus', true)
    expect(modelFavorites('code')).toEqual(['codex:gpt-5.5', 'claude:opus'])
    setModelFavorite('code', 'codex:gpt-5.5', false)
    expect(modelFavorites('code')).toEqual(['claude:opus'])
  })

  it('chat and code favorites never mix', () => {
    setModelFavorite('chat', 'openrouter', true)
    setModelFavorite('code', 'claude:opus', true)
    expect(modelFavorites('chat')).toEqual(['openrouter'])
    expect(modelFavorites('code')).toEqual(['claude:opus'])
  })

  it('starring keeps the efforts already saved', () => {
    setModelEffort('claude:opus', 'high')
    setModelFavorite('code', 'claude:opus', true)
    expect(saved()).toEqual({ chat: [], code: ['claude:opus'], efforts: { 'claude:opus': 'high' } })
  })
})

describe('phone model efforts', () => {
  it("saves a real effort or 'default' per model and refuses anything else", () => {
    setModelEffort('claude:opus', 'xhigh')
    setModelEffort('codex:gpt-5.5', 'default')
    setModelEffort('claude:opus', 'turbo')
    setModelEffort('claude:sonnet', '')
    expect(modelEfforts()).toEqual({ 'claude:opus': 'xhigh', 'codex:gpt-5.5': 'default' })
  })
})

describe('reading a damaged prefs file', () => {
  it('a missing or corrupt file reads as empty', () => {
    writeFileSync(file(), '{not json')
    expect(modelFavorites('code')).toEqual([])
    expect(modelEfforts()).toEqual({})
  })

  it('keeps only string ids and string efforts from a hand-edited file', () => {
    writeFileSync(file(), JSON.stringify({ chat: 'openrouter', code: ['claude:opus', 7, null], efforts: { 'claude:opus': 'high', x: 3 } }))
    expect(modelFavorites('chat')).toEqual([])
    expect(modelFavorites('code')).toEqual(['claude:opus'])
    expect(modelEfforts()).toEqual({ 'claude:opus': 'high' })
  })

  it('a favorite written over a corrupt file still saves', () => {
    writeFileSync(file(), 'garbage')
    setModelFavorite('code', 'claude:opus', true)
    expect(saved()).toEqual({ chat: [], code: ['claude:opus'], efforts: {} })
  })
})
