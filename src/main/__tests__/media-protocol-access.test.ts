import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ home: '', handler: undefined as unknown as (r: Request) => Response }))

vi.mock('electron', () => ({
  protocol: { handle: (_scheme: string, fn: (r: Request) => Response) => void (h.handler = fn) }
}))
vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return { ...actual, homedir: () => h.home }
})
vi.mock('../store/paths', () => {
  const own = (name: string): string => `/nonexistent-mm/${name}`
  return {
    PATHS: {
      RUNS: own('runs'),
      CAPTURES: own('captures'),
      APP_ICONS: own('icons'),
      FAVICONS: own('favicons'),
      LINK_PREVIEWS: own('previews'),
      MIGHTY_PROJECT_IMAGES: own('images'),
      TMP: own('tmp')
    }
  }
})
vi.mock('../store/prefs', () => ({ PREFS: { getOsScreenshots: () => false } }))
vi.mock('../capture/os-screenshots', () => ({ screenshotDir: () => '' }))
vi.mock('../agent-relay/mcp/http-listener', () => ({ listedAgentSessions: () => [] }))

import { registerMediaProtocol } from '../media-protocol'

function put(rel: string): string {
  const path = join(h.home, rel)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'data')
  return path
}

const status = async (path: string): Promise<number> => {
  const res = h.handler(new Request(`media://file/${encodeURIComponent(path)}`))
  await res.body?.cancel()
  return res.status
}

beforeAll(() => {
  h.home = realpathSync(mkdtempSync(join(tmpdir(), 'mm-media-')))
  registerMediaProtocol()
})
afterAll(() => rmSync(h.home, { recursive: true, force: true }))

describe('what media:// will hand to a window', () => {
  it('shows pictures and videos agents save under .claude and .codex', async () => {
    expect(await status(put('proj/.claude/artifacts/shot.png'))).toBe(200)
    expect(await status(put('proj/.codex/out/cut.mp4'))).toBe(200)
  })

  it.each(['.claude/settings.json', '.claude/.credentials.json', '.claude/projects/chat.jsonl', '.codex/auth.json', '.codex/config.toml'])(
    'refuses %s',
    async (rel) => {
      expect(await status(put(rel))).toBe(403)
    }
  )

  it('refuses a picture inside a key folder', async () => {
    expect(await status(put('.ssh/shot.png'))).toBe(403)
  })

  it('refuses a picture name that links to a login file', async () => {
    const link = join(h.home, 'proj/.claude/artifacts/innocent.png')
    mkdirSync(join(link, '..'), { recursive: true })
    symlinkSync(put('.codex/auth.json'), link)
    expect(await status(link)).toBe(403)
  })
})
