import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('fs', () => ({
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  appendFileSync: vi.fn(),
  unlinkSync: vi.fn(),
  existsSync: vi.fn(() => false),
  readFileSync: vi.fn(() => '')
}))
vi.mock('../../supabase', () => ({ getSupabase: vi.fn() }))

import { runBackend } from '../runner'
import { BACKENDS, type HttpRunCtx } from '../adapters'
import { PREFS } from '../../store/prefs'

afterEach(() => vi.restoreAllMocks())

async function modelFor(opts: { fast?: boolean; selectedModelOverride?: string }): Promise<string | undefined> {
  vi.spyOn(PREFS, 'getChatModel').mockReturnValue('big/expensive-pick')
  const seen: HttpRunCtx[] = []
  vi.spyOn(BACKENDS.openrouter, 'runHttp' as never).mockImplementation((async (ctx: HttpRunCtx) => void seen.push(ctx)) as never)
  await runBackend({
    backend: 'openrouter',
    runId: 'fast-http',
    systemPrompt: '',
    userPrompt: 'hi',
    runDir: '/tmp',
    mode: 'ask',
    onPhase: () => {},
    onDone: () => {},
    ...opts
  })
  expect(seen).toHaveLength(1)
  return seen[0].selectedModel
}

describe('which OpenRouter model a run is billed on', () => {
  it('a chat uses the model the user picked', async () => {
    expect(await modelFor({})).toBe('big/expensive-pick')
  })

  it('a background fast run uses the cheap model, not the picked one', async () => {
    expect(await modelFor({ fast: true })).toBe(BACKENDS.openrouter.fastModelName)
    expect(BACKENDS.openrouter.fastModelName).toBeTruthy()
  })

  it('a model the caller names beats the fast one', async () => {
    expect(await modelFor({ fast: true, selectedModelOverride: 'a/project-model' })).toBe('a/project-model')
  })
})
