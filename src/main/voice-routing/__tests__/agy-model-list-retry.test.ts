import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ agyOut: [] as string[], agyCalls: 0 }))

vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (bin: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
    if (bin !== '/bin/agy') return cb(null, '')
    h.agyCalls++
    cb(null, h.agyOut.shift() ?? '')
  }
}))
vi.mock('../../store/paths', () => ({ PATHS: { CODEX_CATALOG_FILE: '/nonexistent/catalog.json' } }))
vi.mock('../../platform', async () => ({ isAgentMarkerEnv: (await vi.importActual<typeof import('../../platform/macos/shell')>('../../platform/macos/shell')).isAgentMarkerEnv, clearBinaryCache: () => undefined, resolveBinary: (name: string) => `/bin/${name}` }))
vi.mock('../new-agent-sink', () => ({ availableHarnesses: () => ['antigravity'], defaultCodeUiHarness: () => 'claude' }))
vi.mock('../../capture/binaries', () => ({ installCliPackage: async () => undefined }))
vi.mock('../../backend/local-models', () => ({
  isOllamaRunning: async () => false,
  listCodingModels: async () => [],
  ensureAgentModel: async () => ({ error: 'unused' }),
  pullOllamaModel: async () => false
}))
vi.mock('../../backend/local-setup', () => ({ setUpLocalBackend: async () => ({ ok: false }) }))
vi.mock('../../backend/openrouter', () => ({
  hasOpenRouterKey: async () => false,
  listOpenRouterModels: async () => [],
  openRouterThinks: () => false,
  openRouterMeta: () => undefined
}))

const FULL = 'gemini-4-neon\tGemini 4 Neon\ngemini-4-carbon\tGemini 4 Carbon\nclaude-opus-5-5\tClaude Opus 5.5\n'
const BLIP = 'claude-opus-5-5\tClaude Opus 5.5\n'
const TWO = 'gemini-4-neon\tGemini 4 Neon\nclaude-opus-5-5\tClaude Opus 5.5\n'

type Mod = typeof import('../agent-models')
async function fresh(): Promise<Mod> {
  vi.resetModules()
  return import('../agent-models')
}
const agyModels = async (m: Mod): Promise<string[]> =>
  (await m.listAgentModels()).filter((o) => o.harness === 'antigravity' && o.model).map((o) => o.model as string)

beforeEach(() => {
  h.agyOut = []
  h.agyCalls = 0
})

describe('Antigravity model list: a shorter answer is read again (2946a893d)', () => {
  it('a one-call drop of the Gemini models is replaced by the full second read', async () => {
    const m = await fresh()
    h.agyOut = [FULL]
    expect(await agyModels(m)).toHaveLength(3)
    m.clearAntigravityModelCache()
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(m)).toEqual(['gemini-4-neon', 'gemini-4-carbon', 'claude-opus-5-5'])
    expect(h.agyCalls).toBe(3)
  })

  it('a list that is shorter on both reads is the real list now', async () => {
    const m = await fresh()
    h.agyOut = [FULL]
    await agyModels(m)
    m.clearAntigravityModelCache()
    h.agyOut = [TWO, TWO]
    expect(await agyModels(m)).toEqual(['gemini-4-neon', 'claude-opus-5-5'])
    m.clearAntigravityModelCache()
    h.agyOut = [TWO]
    expect(await agyModels(m)).toEqual(['gemini-4-neon', 'claude-opus-5-5'])
    expect(h.agyCalls).toBe(4)
  })

  it('the retry keeps the longer of the two reads', async () => {
    const m = await fresh()
    h.agyOut = [FULL]
    await agyModels(m)
    m.clearAntigravityModelCache()
    h.agyOut = [TWO, BLIP]
    expect(await agyModels(m)).toEqual(['gemini-4-neon', 'claude-opus-5-5'])
  })

  it('the first read of a session is never retried', async () => {
    const m = await fresh()
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(m)).toEqual(['claude-opus-5-5'])
    expect(h.agyCalls).toBe(1)
  })

  it('an empty read does not lower the bar for the next one', async () => {
    const m = await fresh()
    h.agyOut = [FULL]
    await agyModels(m)
    m.clearAntigravityModelCache()
    h.agyOut = ['', '']
    expect(await agyModels(m)).toEqual([])
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(m)).toHaveLength(3)
  })
})
