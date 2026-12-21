import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  broadcast: [] as Array<Record<string, unknown>>,
  sessions: new Map<string, { sessionId: string }>(),
  stamp: '1000:42' as string | null,
  undoRev: 0,
  turns: [] as Array<{ role: string; at: number; text: string }>
}))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: () => {} } }))
vi.mock('../../store/mighty', () => ({ onProjectsWritten: () => {}, MIGHTY: { listProjects: () => [] } }))
vi.mock('../../phone-remote/server', () => ({ sendToPhone: (msg: Record<string, unknown>) => h.broadcast.push(msg) }))
vi.mock('../../phone-remote/relay-http', () => ({
  transcriptMedia: () => [],
  transcriptSession: (label: string) => h.sessions.get(label)
}))
vi.mock('../../agent-relay/session-checklist', () => ({ readSessionChecklist: () => null }))
vi.mock('../../agent-relay/session-transcript', () => ({
  readRunningHelpers: () => [],
  readSessionTools: async () => [],
  readSessionTouched: async () => ({ edits: {}, reads: {}, deploys: [], asked: {} }),
  readSessionTranscript: () => h.turns,
  sessionTranscriptStamp: () => h.stamp
}))
vi.mock('../../agent-relay/checkpoints', () => ({
  checkpointRev: () => h.undoRev,
  withUndoStates: async <T,>(_s: unknown, turns: T[]) => turns,
  toggleTurnUndo: async () => ({ ok: true })
}))
vi.mock('../../agent-relay/project-ideas', () => ({ projectIdeas: async () => null }))
vi.mock('../mcp-connections', () => ({ listMcpConnections: async () => [] }))
vi.mock('../phone-remote-chat', () => ({ projectImageBase64: () => undefined }))
vi.mock('../phone-remote-share', () => ({ takeReplyImagePath: () => undefined }))
vi.mock('../agent-relay', () => ({ startCodeSession: async () => ({ ok: true }) }))
vi.mock('../../agent-relay/session-control', () => ({ resolveSessionRef: () => undefined }))

import { handleRelaySessionTranscript } from '../phone-remote-ai'

const ask = async (label: string, sinceRev?: string) => {
  const private_: Array<Record<string, unknown>> = []
  await handleRelaySessionTranscript(
    { type: 'relaySessionTranscript', label, ...(sinceRev !== undefined ? { sinceRev } : {}) },
    (event) => private_.push(event as Record<string, unknown>)
  )
  return private_
}

beforeEach(() => {
  h.broadcast = []
  h.sessions.clear()
  h.sessions.set('live', { sessionId: 'abc' })
  h.stamp = '1000:42'
  h.undoRev = 0
  h.turns = [
    { role: 'you', at: 1, text: 'hi' },
    { role: 'agent', at: 2, text: 'hello' }
  ]
})

describe('relaySessionTranscript sinceRev polling', () => {
  it('broadcasts the full transcript with a rev on a first ask, never as a private reply', async () => {
    const private_ = await ask('live')
    expect(private_).toEqual([])
    expect(h.broadcast).toHaveLength(1)
    expect(h.broadcast[0]).toMatchObject({ type: 'relayTranscript', label: 'live', rev: '1000:42:0' })
    expect((h.broadcast[0].turns as unknown[]).length).toBe(2)
  })

  it('answers only the asking phone with unchanged when its rev is current', async () => {
    const private_ = await ask('live', '1000:42:0')
    expect(h.broadcast).toEqual([])
    expect(private_).toEqual([{ type: 'relayTranscript', label: 'live', unchanged: true, rev: '1000:42:0', turns: [] }])
  })

  it('broadcasts the full transcript when the file changed since the phone last looked', async () => {
    const private_ = await ask('live', '999:40:0')
    expect(private_).toEqual([])
    expect(h.broadcast[0]).toMatchObject({ rev: '1000:42:0' })
    expect(h.broadcast[0].unchanged).toBeUndefined()
  })

  it('treats an undo as a change even when the transcript file did not move', async () => {
    h.undoRev = 3
    const private_ = await ask('live', '1000:42:0')
    expect(private_).toEqual([])
    expect(h.broadcast[0]).toMatchObject({ rev: '1000:42:3' })
  })

  it('never says unchanged for a transcript with no file stamp, even if the rev string matches', async () => {
    h.stamp = null
    await ask('live')
    const memRev = h.broadcast[0].rev as string
    expect(memRev).toBe('mem:2:2:0')
    h.broadcast = []
    const private_ = await ask('live', memRev)
    expect(private_).toEqual([])
    expect(h.broadcast).toHaveLength(1)
  })

  it('broadcasts no-session for an unknown label', async () => {
    const private_ = await ask('gone', 'whatever')
    expect(private_).toEqual([])
    expect(h.broadcast).toEqual([{ type: 'relayTranscript', label: 'gone', turns: [], reason: 'no-session', rev: 'no-session' }])
  })

  it('marks an empty transcript as no-transcript', async () => {
    h.turns = []
    await ask('live')
    expect(h.broadcast[0]).toMatchObject({ turns: [], reason: 'no-transcript' })
  })
})
