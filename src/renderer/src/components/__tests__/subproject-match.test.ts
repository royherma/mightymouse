import { describe, expect, it } from 'vitest'
import type { AgentRelaySessionInfo, AgentTranscriptTurn, SubprojectInfo } from '../../../../shared/types'
import { matchSubproject } from '../SubprojectAvatar'

const ROOT = '/Users/dev/duotecho'
const sub = (name: string): SubprojectInfo => ({ name, folder: `${ROOT}/${name}` })
const SUBS = [sub('shop'), sub('shop-admin'), sub('docs'), sub('ios'), sub('worker')]

const session = (over: Partial<AgentRelaySessionInfo> = {}): AgentRelaySessionInfo =>
  ({ label: 'claude', cwd: ROOT, ...over }) as AgentRelaySessionInfo
const turn = (text: string, over: Partial<AgentTranscriptTurn> = {}): AgentTranscriptTurn => ({ role: 'agent', at: 0, text, ...over })

describe('matchSubproject', () => {
  it('no sub-projects, no match', () => {
    expect(matchSubproject([], session({ cwd: `${ROOT}/shop` }), [])).toBeNull()
  })

  it('an agent started inside a sub-project folder takes that sub-project, even over the chat', () => {
    expect(matchSubproject(SUBS, session({ cwd: `${ROOT}/worker/src` }), [turn('edited shop-admin/x.ts')])?.name).toBe('worker')
    expect(matchSubproject(SUBS, session({ cwd: `${ROOT}/worker` }), [])?.name).toBe('worker')
  })

  it('a sibling folder that shares a prefix is not inside it', () => {
    expect(matchSubproject(SUBS, session({ cwd: `${ROOT}/shop-admin/src` }), [])?.name).toBe('shop-admin')
    expect(matchSubproject([sub('shop')], session({ cwd: `${ROOT}/shopfront` }), [])).toBeNull()
  })

  it('cwd matching ignores case', () => {
    expect(matchSubproject(SUBS, session({ cwd: `${ROOT.toUpperCase()}/WORKER` }), [])?.name).toBe('worker')
  })

  it('the session title names the sub-project, dashed name written with spaces', () => {
    expect(matchSubproject(SUBS, session({ aiTitle: 'Fix the Shop Admin login page' }), [])?.name).toBe('shop-admin')
    expect(matchSubproject(SUBS, session({ stated: 'worker deploy' }), [])?.name).toBe('worker')
  })

  it('a whole-word match only: "shopping" is not "shop"', () => {
    expect(matchSubproject(SUBS, session({ aiTitle: 'shopping cart totals' }), [])).toBeNull()
  })

  it('generic folder names and names under 3 letters never match by words', () => {
    const subs = [sub('docs'), sub('ui')]
    expect(matchSubproject(subs, session({ aiTitle: 'update the docs and the ui' }), [turn('rewrote docs and ui')])).toBeNull()
  })

  it('a generic folder still matches by cwd', () => {
    expect(matchSubproject(SUBS, session({ cwd: `${ROOT}/docs/guides` }), [])?.name).toBe('docs')
  })

  it('a file path in the latest turns picks the folder it lives in', () => {
    const turns = [turn('looked at things'), turn('done', { files: [`${ROOT}/ios/App/Info.plist`] })]
    expect(matchSubproject(SUBS, session(), turns)?.name).toBe('ios')
  })

  it('a relative path naming the sub-project counts too', () => {
    expect(matchSubproject(SUBS, session(), [turn('changed apps/worker/index.ts and ran the tests')])?.name).toBe('worker')
  })

  it('the newest turn wins when turns name different sub-projects', () => {
    const turns = [turn(`edited ${ROOT}/worker/a.ts`), turn(`edited ${ROOT}/shop/b.ts`)]
    expect(matchSubproject(SUBS, session(), turns)?.name).toBe('shop')
  })

  it('any path in the recent turns beats a bare name in a newer turn', () => {
    const turns = [turn(`edited ${ROOT}/worker/a.ts`), turn('now the shop page')]
    expect(matchSubproject(SUBS, session(), turns)?.name).toBe('worker')
  })

  it('falls back to a name mentioned in a turn or its recap', () => {
    expect(matchSubproject(SUBS, session(), [turn('the worker is down again')])?.name).toBe('worker')
    expect(matchSubproject(SUBS, session(), [turn('done', { recap: 'Fixed shop checkout' })])?.name).toBe('shop')
  })

  it('looks at the last 24 turns only', () => {
    const turns = [turn(`edited ${ROOT}/worker/a.ts`), ...Array.from({ length: 24 }, () => turn('ok'))]
    expect(matchSubproject(SUBS, session(), turns)).toBeNull()
    expect(matchSubproject(SUBS, session(), turns.slice(0, 24))?.name).toBe('worker')
  })

  it('a camel-case project name matches its joined word', () => {
    expect(matchSubproject([sub('Acme')], session({ aiTitle: 'acme onboarding' }), [])?.name).toBe('Acme')
  })

  it('a name with regex characters is matched literally', () => {
    const subs = [sub('c++lib')]
    expect(matchSubproject(subs, session({ aiTitle: 'moved c++lib headers' }), [])?.name).toBe('c++lib')
    expect(matchSubproject(subs, session({ aiTitle: 'moved cclib headers' }), [])).toBeNull()
  })
})
