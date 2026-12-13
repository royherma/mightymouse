import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const BIN = join(tmpdir(), `mm-sensitive-ctx-${process.pid}`)
const ASKED = join(BIN, 'asked')
const savedPath = process.env.PATH

vi.mock('../../../shared/config', () => ({ CONFIG: { OSASCRIPT_TIMEOUT_MS: 2000 } }))

import { isSensitiveCaptureContext } from '../private-window'

const ctx = (frontApp: string, windowTitle = 'Inbox'): Parameters<typeof isSensitiveCaptureContext>[0] =>
  ({ frontApp, windowTitle, browserURL: null }) as Parameters<typeof isSensitiveCaptureContext>[0]

beforeAll(() => {
  mkdirSync(BIN, { recursive: true })
  writeFileSync(join(BIN, 'osascript'), `#!/bin/sh\ncat >/dev/null\ntouch "${ASKED}"\necho "$MM_FAKE_WINDOW_MODE"\n`)
  chmodSync(join(BIN, 'osascript'), 0o755)
  process.env.PATH = `${BIN}:${savedPath}`
})
beforeEach(() => {
  rmSync(ASKED, { force: true })
  process.env.MM_FAKE_WINDOW_MODE = 'normal'
})
afterAll(() => {
  process.env.PATH = savedPath
  delete process.env.MM_FAKE_WINDOW_MODE
  rmSync(BIN, { recursive: true, force: true })
})

describe('a listen screenshot is skipped when the front window could hold secrets', () => {
  it.each(['1Password 8', '1Password', 'Bitwarden', 'Keychain Access', 'Passwords', 'KeePassXC', 'Dashlane', 'LastPass'])(
    '%s is sensitive, decided without asking any browser',
    async (app) => {
      expect(await isSensitiveCaptureContext(ctx(app))).toBe(true)
      expect(existsSync(ASKED)).toBe(false)
    }
  )

  it('a private window titled as such is sensitive', async () => {
    expect(await isSensitiveCaptureContext(ctx('Safari', 'Private Browsing'))).toBe(true)
    expect(await isSensitiveCaptureContext(ctx('Microsoft Edge', 'New tab - [InPrivate]'))).toBe(true)
  })

  it('a Chrome window that reports incognito is sensitive even with an ordinary title', async () => {
    process.env.MM_FAKE_WINDOW_MODE = 'incognito'
    expect(await isSensitiveCaptureContext(ctx('Google Chrome', 'Inbox'))).toBe(true)
  })

  it('an ordinary Chrome window, an ordinary app, or no front app is fine to capture', async () => {
    expect(await isSensitiveCaptureContext(ctx('Google Chrome', 'Inbox'))).toBe(false)
    expect(await isSensitiveCaptureContext(ctx('Slack', 'general'))).toBe(false)
    expect(await isSensitiveCaptureContext(ctx('', ''))).toBe(false)
  })
})
