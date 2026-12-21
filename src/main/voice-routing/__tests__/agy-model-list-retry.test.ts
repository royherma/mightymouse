import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ agyOut: [] as Array<string | Error | 'hang'>, agyCalls: 0, file: '', pick: '', hung: (() => undefined) as (text: string) => void }))

vi.mock('child_process', async (orig) => ({
  ...(await orig<typeof import('child_process')>()),
  execFile: (bin: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
    if (bin !== '/bin/agy') return cb(null, '')
    h.agyCalls++
    const out = h.agyOut.shift() ?? ''
    if (out === 'hang') h.hung = (text) => cb(null, text)
    else if (out instanceof Error) cb(out, '')
    else cb(null, out)
  }
}))
vi.mock('../../store/paths', () => ({ PATHS: { CODEX_CATALOG_FILE: '/nonexistent/catalog.json', get AGENT_MODEL_LISTS_FILE() { return h.file }, get CODE_AGENT_MODEL_FILE() { return h.pick } } }))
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

let dir = ''
beforeEach(() => {
  h.agyOut = []
  h.agyCalls = 0
  dir = mkdtempSync(join(tmpdir(), 'agy-models-'))
  h.file = join(dir, 'agent-model-lists.json')
  h.pick = join(dir, 'code-agent-model.txt')
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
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

  it('the first read ever is never retried', async () => {
    const m = await fresh()
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(m)).toEqual(['claude-opus-5-5'])
    expect(h.agyCalls).toBe(1)
  })

  it('an empty read keeps the last list and does not lower the bar for the next one', async () => {
    const m = await fresh()
    h.agyOut = [FULL]
    await agyModels(m)
    m.clearAntigravityModelCache()
    h.agyOut = ['']
    expect(await agyModels(m)).toHaveLength(3)
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(m)).toHaveLength(3)
  })
})

describe('Antigravity model list: a failed read keeps the last good list', () => {
  const ALL = ['gemini-4-neon', 'gemini-4-carbon', 'claude-opus-5-5']

  it('a timeout right after an app restart still lists every model from the last run', async () => {
    h.agyOut = [FULL]
    await agyModels(await fresh())
    h.agyOut = [new Error('timed out waiting for available models')]
    expect(await agyModels(await fresh())).toEqual(ALL)
  })

  it('the first read after a restart is compared with the last run, so a short answer is read again', async () => {
    h.agyOut = [FULL]
    await agyModels(await fresh())
    h.agyOut = [BLIP, FULL]
    expect(await agyModels(await fresh())).toEqual(ALL)
  })

  it('a failure with nothing saved is empty, and the next open reads again', async () => {
    const m = await fresh()
    h.agyOut = [new Error('timeout'), FULL]
    expect(await agyModels(m)).toEqual([])
    expect(await agyModels(m)).toEqual(ALL)
  })

  it('after failures it retries by itself, then tells the open picker once the models are back', async () => {
    vi.useFakeTimers()
    const m = await fresh()
    const { onModelListsChanged } = await import('../cli-model-list')
    const changed = vi.fn()
    onModelListsChanged(changed)
    h.agyOut = [new Error('timeout'), new Error('timeout'), FULL]
    expect(await agyModels(m)).toEqual([])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(h.agyCalls).toBe(2)
    expect(changed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(await agyModels(m)).toEqual(ALL)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.agyCalls).toBe(3)
  })

  it('a slow read does not hold the picker past 5 seconds, and still lands when it finishes', async () => {
    vi.useFakeTimers()
    const m = await fresh()
    const { onModelListsChanged } = await import('../cli-model-list')
    const changed = vi.fn()
    onModelListsChanged(changed)
    h.agyOut = ['hang']
    const first = agyModels(m)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await first).toEqual([])
    await vi.advanceTimersByTimeAsync(30_000)
    h.hung(FULL)
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(await agyModels(m)).toEqual(ALL)
    expect(h.agyCalls).toBe(1)
  })

  it('the saved Neon pick is kept while its list is missing, and dropped only when a loaded list lacks it', async () => {
    writeFileSync(h.pick, 'antigravity:gemini-4-neon')
    const m = await fresh()
    h.agyOut = [new Error('timeout'), BLIP]
    expect((await m.agentModelsState()).selected).toEqual({ harness: 'antigravity', model: 'gemini-4-neon' })
    expect((await m.agentModelsState()).selected).toEqual({ harness: 'claude', model: '' })
  })
})
