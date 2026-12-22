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

  it('a cross-project session mentioning 3+ sub-projects returns null even with a folder path', () => {
    const subs = [sub('halfare'), sub('acme'), sub('catalog-app'), sub('daybook')]
    const turns = [
      turn('checked daybook and acme jobs'),
      turn(`ran check in ${ROOT}/halfare/status.ts`),
      turn('catalog-app is healthy')
    ]
    expect(matchSubproject(subs, session({ aiTitle: 'Morning Factory Status Check' }), turns)).toBeNull()
  })

  it('passing bare-text mentions of 2 sub-projects return null instead of picking the last one', () => {
    const subs = [sub('halfare'), sub('acme')]
    const turns = [turn('checked halfare and acme skills')]
    expect(matchSubproject(subs, session({ aiTitle: 'Current model identity' }), turns)).toBeNull()
  })

  it('underscore dirs and generic words like site/money/videos never match by text', () => {
    const subs = [sub('_media'), sub('site'), sub('money'), sub('videos')]
    const turns = [turn('checked the site, money, videos and _media')]
    expect(matchSubproject(subs, session({ aiTitle: 'Cut jam situation monitor' }), turns)).toBeNull()
  })

  it('borrowing node_modules from a sibling does not steal the icon from the dominant sub-project', () => {
    const subs = [sub('labelco'), sub('music-video-lab')]
    const turns = [
      turn(`edited ${ROOT}/labelco/server.mjs`),
      turn(`edited ${ROOT}/labelco/index.html`),
      turn(`node - ${ROOT}/music-video-lab/node_modules/playwright-core`)
    ]
    expect(matchSubproject(subs, session({ aiTitle: 'Nimbus X Demo Videos Strategy' }), turns)?.name).toBe('labelco')
  })

  it('dominant sub-project wins over a stray mention or unrelated absolute path', () => {
    const subs = [sub('agora'), sub('ShowAndTell'), sub('tg-events')]
    const turns = [
      turn(`read ${ROOT}/agora/data/plan.json`),
      turn(`edited ${ROOT}/agora/docs/spec.md`),
      turn('ran ~/Desktop/Development/ShowAndTell/bin/asc GET /v1/apps'),
      turn('zero tg-events references in agora/apps/')
    ]
    expect(matchSubproject(subs, session({ aiTitle: 'MRS Social Approval Next Steps' }), turns)?.name).toBe('agora')
  })

  it('an absolute path to another repo with the same folder name does not match a local sub-project', () => {
    const subs = [sub('ShowAndTell')]
    const turns = [turn('cd ~/Desktop/Development/ShowAndTell && git status')]
    expect(matchSubproject(subs, session({ aiTitle: 'Restarting make gitymouse' }), turns)).toBeNull()
  })
})
