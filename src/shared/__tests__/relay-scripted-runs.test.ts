import { describe, it, expect } from 'vitest'
import { isScriptedRun, sessionsWorthListing } from '../relay-sessions'
import { sessionArchiveKey } from '../session-archive'
import type { AgentRelaySessionInfo } from '../types'

function session(label: string, extra: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo {
  return { label, stated: label, tldr: 'did a thing', ...extra }
}

describe('scripted claude -p runs never list as agents', () => {
  it('flags every SDK entrypoint and nothing else', () => {
    for (const entrypoint of ['sdk-cli', 'sdk-ts', 'sdk-py']) expect(isScriptedRun(session('s', { entrypoint }))).toBe(true)
    for (const entrypoint of ['cli', 'claude-vscode', undefined]) expect(isScriptedRun(session('s', { entrypoint }))).toBe(false)
  })

  it('drops a scripted run that spoke, while keeping an interactive one that spoke', () => {
    const listed = sessionsWorthListing([session('script', { entrypoint: 'sdk-cli' }), session('human', { entrypoint: 'cli' })], undefined)
    expect(listed.map((s) => s.label)).toEqual(['human'])
  })

  it('drops a scripted run even when pinned or archived with keepArchived', () => {
    const pinned = session('pinned-script', { entrypoint: 'sdk-ts' })
    const archived = session('archived-script', { entrypoint: 'sdk-py' })
    const marks = { [sessionArchiveKey(pinned)]: { pinned: true }, [sessionArchiveKey(archived)]: { archived: true } }
    expect(sessionsWorthListing([pinned, archived], marks as never, true)).toEqual([])
  })
})
