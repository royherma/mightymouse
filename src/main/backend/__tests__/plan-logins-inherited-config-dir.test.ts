import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { PlanLogin } from '../../../shared/plan-logins'

const root = vi.hoisted(() => ({ dir: '' }))

vi.mock('../../store/paths', () => ({
  PATHS: {
    get ROOT() {
      return root.dir
    }
  }
}))
vi.mock('../../platform', () => ({ shell: { env: () => ({}) }, resolveBinary: () => null, clearBinaryCache: () => {} }))
vi.mock('../adapters', () => ({ BACKENDS: {} }))

const login = (id: string, dir: string | null): PlanLogin => ({
  id, backend: 'claude', email: `${id}@example.com`, plan: 'max', dir, windows: [], checkedAt: null, limitedUntil: null
})

async function loadWith(inherited: string | undefined, saved: PlanLogin[]): Promise<typeof import('../plan-logins')> {
  root.dir = mkdtempSync(join(tmpdir(), 'mm-plan-inherit-'))
  writeFileSync(join(root.dir, 'plan-logins.json'), JSON.stringify(saved))
  if (inherited === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = inherited
  vi.resetModules()
  return import('../plan-logins')
}

const saved = process.env.CLAUDE_CONFIG_DIR
afterEach(() => {
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = saved
})

describe('a CLAUDE_CONFIG_DIR inherited from the launching shell', () => {
  it('is dropped when plan logins load, so the default login really is the default account', async () => {
    await loadWith('/Users/someone/.claude-pilot', [login('claude-default', null)])
    expect(process.env.CLAUDE_CONFIG_DIR).toBeUndefined()
  })

  it('the default login runs with no CLAUDE_CONFIG_DIR at all (an explicit ~/.claude signs out)', async () => {
    const m = await loadWith('/Users/someone/.claude-pilot', [login('claude-default', null)])
    expect(m.pickedLoginEnv('claude')).toEqual({})
  })

  it('an added login still gets its own folder', async () => {
    const m = await loadWith('/Users/someone/.claude-pilot', [login('claude-work', '/logins/claude-work')])
    m.setPlanLoginPick('claude', 'claude-work')
    expect(m.pickedLoginEnv('claude')).toEqual({ CLAUDE_CONFIG_DIR: '/logins/claude-work' })
  })
})
