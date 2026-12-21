import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHANNELS } from '../../../shared/ipc'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  deleteResult: { ok: true } as { ok: boolean; error?: string },
  prefs: { onboardingComplete: true, onboardingStep: 'done' as string | null, tourSeen: true },
  trayRefreshes: 0
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn) },
  shell: { openExternal: async () => {} }
}))
vi.mock('../../auth', () => ({
  sendCode: async () => ({}),
  verifyCode: async () => ({}),
  signInWithPassword: async () => ({}),
  signOut: async () => ({}),
  getSession: async () => null,
  deleteAccount: async () => h.deleteResult
}))
vi.mock('../../supabase', () => ({ getSupabase: () => null }))
vi.mock('../../billing', () => ({
  fetchBalanceCents: async () => 0,
  listUsageEvents: async () => [],
  fetchSubscriptionStatus: async () => null,
  fetchUsage: async () => null
}))
vi.mock('../../analytics', () => ({ track: () => {} }))
vi.mock('../../index', () => ({ refreshTrayMenu: () => void h.trayRefreshes++ }))
vi.mock('../../store/prefs', () => ({
  PREFS: new Proxy(
    {
      setOnboardingComplete: (on: boolean) => void (h.prefs.onboardingComplete = on),
      clearOnboardingStep: () => void (h.prefs.onboardingStep = null),
      setTourSeen: (on: boolean) => void (h.prefs.tourSeen = on)
    } as Record<string, unknown>,
    { get: (target, key: string) => target[key] ?? (() => undefined) }
  )
}))

import { registerAuthBillingHandlers } from '../auth-billing'

registerAuthBillingHandlers()
const deleteAccount = (): Promise<unknown> => h.handlers.get(CHANNELS.authDeleteAccount)!({}) as Promise<unknown>

beforeEach(() => {
  h.prefs = { onboardingComplete: true, onboardingStep: 'done', tourSeen: true }
  h.trayRefreshes = 0
})

describe('deleting your account', () => {
  it('restarts setup on the next sign-in once the account is gone', async () => {
    h.deleteResult = { ok: true }
    expect(await deleteAccount()).toEqual({ ok: true })
    expect(h.prefs).toEqual({ onboardingComplete: false, onboardingStep: null, tourSeen: false })
    expect(h.trayRefreshes).toBe(1)
  })

  it('keeps setup finished when the delete failed, so a still-signed-in user is not sent back to onboarding', async () => {
    h.deleteResult = { ok: false, error: 'network' }
    expect(await deleteAccount()).toEqual({ ok: false, error: 'network' })
    expect(h.prefs).toEqual({ onboardingComplete: true, onboardingStep: 'done', tourSeen: true })
    expect(h.trayRefreshes).toBe(0)
  })
})
