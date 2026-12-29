import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./broadcast-shield-harness')).electronMock)
vi.mock('child_process', async () => (await import('./broadcast-shield-harness')).childProcessMock)
vi.mock('../platform', async () => (await import('./broadcast-shield-harness')).platformMock)
vi.mock('../capture/ocr', () => ({ ocrRects: vi.fn() }))

beforeEach(() => void vi.resetModules())
afterEach(() => void vi.restoreAllMocks())

it.each([
  ['www.chase.com', 'https://www.chase.com/accounts'],
  ['localhost:5173', 'http://localhost:5173/users'],
  ['192.168.1.20', 'http://192.168.1.20/admin']
])('a protected site saved as %s covers %s', async (saved, url) => {
  const shield = await import('../broadcast-shield')
  shield.setBroadcastWhitelist('')
  shield.setBroadcastProtectedSites(saved)
  expect(shield.isBroadcastUrlProtected(url)).toBe(true)
})
