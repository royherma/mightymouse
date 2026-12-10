import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIG } from '../../../../shared/config'
import type { MightyProject, MightySession, MightyTurn } from '../../../../shared/types'
import { chatHandoff, groupChats, LOOSE_CHATS, pickSendRoute, PINNED_CHATS } from '../one-app'

const project = (id: string, over: Partial<MightyProject> = {}): MightyProject =>
  ({ id, name: id, created: '', updated: '', ...over }) as MightyProject
const chat = (id: string, over: Partial<MightySession> = {}): MightySession =>
  ({ schema_version: 1, id, created: '', updated: '', title: id, turns: [], ...over }) as MightySession
const turnOf = (q: string, a: string, sources?: string[]): MightyTurn =>
  ({ source: 'chat', q, a, ts: '', ok: true, backend: 'claude', ...(sources ? { sources } : {}) }) as MightyTurn

const ids = (groups: Record<string, MightySession[]>): Record<string, string[]> =>
  Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((s) => s.id)]))

describe('groupChats', () => {
  const projects = [project('p1'), project('p2'), project('old', { archived: true })]

  it('pinned first, loose chats on their own, the rest under their project', () => {
    const sessions = [
      chat('a', { projectId: 'p1' }),
      chat('b'),
      chat('c', { projectId: 'p2', pinned: true }),
      chat('d', { projectId: 'p1' }),
      chat('e', { pinned: true })
    ]
    expect(ids(groupChats(sessions, projects, () => true))).toEqual({
      p1: ['a', 'd'],
      [LOOSE_CHATS]: ['b'],
      [PINNED_CHATS]: ['c', 'e']
    })
  })

  it('a chat in an archived project is left out unless pinned', () => {
    const sessions = [chat('a', { projectId: 'old' }), chat('b', { projectId: 'old', pinned: true })]
    expect(ids(groupChats(sessions, projects, () => true))).toEqual({ [PINNED_CHATS]: ['b'] })
  })

  it('the filter runs before grouping and an empty group is not created', () => {
    const sessions = [chat('a', { projectId: 'p1' }), chat('b', { projectId: 'p2' })]
    expect(ids(groupChats(sessions, projects, (s) => s.id === 'b'))).toEqual({ p2: ['b'] })
  })
})

describe('chatHandoff', () => {
  it('writes the chat as Me/You lines under the hand-off ask, skipping empty replies', () => {
    const out = chatHandoff([turnOf('fix the login', '  Try clearing cookies.  '), turnOf('still broken', '')])
    expect(out.message).toBe(`${CONFIG.UI_LABELS.ONE_APP_HANDOFF}\n\nMe: fix the login\n\nYou: Try clearing cookies.\n\nMe: still broken`)
  })

  it('passes every attached file once', () => {
    const out = chatHandoff([turnOf('a', 'b', ['/x/a.png', '/x/b.ts']), turnOf('c', 'd', ['/x/a.png']), turnOf('e', 'f')])
    expect(out.paths).toEqual(['/x/a.png', '/x/b.ts'])
  })

  it('a long chat keeps its newest part', () => {
    const out = chatHandoff([turnOf('x'.repeat(20_000), ''), turnOf('the latest ask', '')])
    expect(out.message.endsWith('Me: the latest ask')).toBe(true)
    expect(out.message.length).toBe(CONFIG.UI_LABELS.ONE_APP_HANDOFF.length + 2 + 12_000)
  })
})

describe('pickSendRoute (New box, renderer side)', () => {
  const sendRoute = vi.fn()
  const settingsGetPrefs = vi.fn()
  vi.stubGlobal('window', { api: { mighty: { sendRoute }, settingsGetPrefs } })
  afterEach(() => {
    sendRoute.mockReset()
    settingsGetPrefs.mockReset()
  })

  const repo = project('p1', { repoFolder: '/Users/dev/shop', defaultBackend: 'claude' })

  it('a project with a folder asks main with inProject=true', async () => {
    sendRoute.mockResolvedValue('agent')
    expect(await pickSendRoute('fix checkout', repo)).toBe('agent')
    expect(sendRoute).toHaveBeenCalledWith('fix checkout', true)
  })

  it('a project with no folder is not "in a project"', async () => {
    sendRoute.mockResolvedValue('chat')
    await pickSendRoute('hello', project('p2', { defaultBackend: 'claude' }))
    expect(sendRoute).toHaveBeenCalledWith('hello', false)
  })

  it('an empty message skips the decision: agent in a project, chat outside', async () => {
    settingsGetPrefs.mockResolvedValue({ backend: 'claude' })
    expect(await pickSendRoute('   ', repo)).toBe('agent')
    expect(await pickSendRoute('', undefined)).toBe('chat')
    expect(sendRoute).not.toHaveBeenCalled()
  })

  it('an on-device backend, from the project or the global pref, always chats', async () => {
    expect(await pickSendRoute('fix it', { ...repo, defaultBackend: 'local' })).toBe('chat')
    settingsGetPrefs.mockResolvedValue({ backend: 'mlx' })
    expect(await pickSendRoute('fix it', { ...repo, defaultBackend: undefined })).toBe('chat')
    expect(sendRoute).not.toHaveBeenCalled()
  })

  it('the project backend wins over the global pref', async () => {
    settingsGetPrefs.mockResolvedValue({ backend: 'local' })
    sendRoute.mockResolvedValue('agent')
    expect(await pickSendRoute('fix it', repo)).toBe('agent')
  })

  it('a failed call falls back to agent in a project, chat outside', async () => {
    sendRoute.mockRejectedValue(new Error('ipc gone'))
    settingsGetPrefs.mockResolvedValue({ backend: 'claude' })
    expect(await pickSendRoute('fix it', repo)).toBe('agent')
    expect(await pickSendRoute('fix it', undefined)).toBe('chat')
  })
})
