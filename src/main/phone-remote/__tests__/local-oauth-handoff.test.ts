import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ staging: false, signedIn: true }))

vi.mock('../../../shared/config', async (orig) => {
  const actual = await orig<typeof import('../../../shared/config')>()
  return {
    ...actual,
    CONFIG: new Proxy(actual.CONFIG, {
      get: (target, key) => (key === 'IS_STAGING' ? h.staging : Reflect.get(target, key))
    })
  }
})
vi.mock('../../supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: h.signedIn
            ? { access_token: 'secret-access', refresh_token: 'secret-refresh', user: { id: 'u1', email: 'pat@example.com' } }
            : null
        }
      })
    }
  })
}))
vi.mock('../../agent-relay/mcp/build-server', () => ({ buildAgentRelayMcpServer: () => ({}) }))

const { handleLocalOAuthHandoff } = await import('../cloud-mcp')

const PROD = 'https://getmightymouse.com'
const STAGING = 'https://mightymouse-staging.pages.dev'

type Reply = { handled: boolean; status: number; body: string; headers: Record<string, string> }

function call(url: string, method: string, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve) => {
    const reply: Reply = { handled: true, status: 0, body: '', headers: {} }
    const res = {
      setHeader: (k: string, v: string) => void (reply.headers[k.toLowerCase()] = v),
      writeHead(status: number, extra: Record<string, string> = {}) {
        reply.status = status
        for (const [k, v] of Object.entries(extra)) reply.headers[k.toLowerCase()] = v
        return this
      },
      end(body = '') {
        reply.body = body
        resolve(reply)
      }
    }
    const handled = handleLocalOAuthHandoff({ url, method, headers } as unknown as IncomingMessage, res as unknown as ServerResponse)
    if (!handled) resolve({ ...reply, handled })
  })
}
const handoff = (origin: string | undefined, method = 'POST', contentType = 'application/json'): Promise<Reply> =>
  call('/oauth-handoff', method, { ...(origin === undefined ? {} : { origin }), 'content-type': contentType })

beforeEach(() => {
  h.staging = false
  h.signedIn = true
})

describe('handing the signed-in session to the connect page', () => {
  it('our own site gets the session, readable by that site only', async () => {
    const res = await handoff(PROD)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ access_token: 'secret-access', refresh_token: 'secret-refresh', email: 'pat@example.com' })
    expect(res.headers['access-control-allow-origin']).toBe(PROD)
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it.each([
    ['no origin', undefined],
    ['a sandboxed page', 'null'],
    ['another site', 'https://evil.example'],
    ['our name as a prefix', 'https://getmightymouse.com.evil.example'],
    ['plain http', 'http://getmightymouse.com'],
    ['another subdomain', 'https://preview.getmightymouse.com'],
    ['a staging preview deploy', 'https://abc123.mightymouse-staging.pages.dev']
  ])('%s is refused on both routes and learns nothing', async (_name, origin) => {
    const ready = await call('/oauth-ready', 'GET', origin === undefined ? {} : { origin })
    for (const res of [await handoff(origin), ready]) {
      expect(res.status).toBe(403)
      expect(res.headers).not.toHaveProperty('access-control-allow-origin')
      expect(res.body).not.toMatch(/secret-|pat@example\.com/)
    }
  })

  it.each([
    ['prod app, staging page', false, STAGING],
    ['staging app, prod page', true, PROD]
  ])('%s: the session is not handed over', async (_name, staging, origin) => {
    h.staging = staging
    const res = await handoff(origin)
    expect(res.status).toBe(409)
    expect(res.body).not.toContain('secret-')
  })

  it('a staging app hands over to the staging page', async () => {
    h.staging = true
    expect((await handoff(STAGING)).status).toBe(200)
  })

  it('a form-style post or a GET never returns the session', async () => {
    const form = await handoff(PROD, 'POST', 'text/plain')
    const get = await handoff(PROD, 'GET')
    expect([form.status, get.status]).toEqual([415, 405])
    expect(form.body + get.body).not.toContain('secret-')
  })

  it('signed out answers 401', async () => {
    h.signedIn = false
    expect((await handoff(PROD)).status).toBe(401)
  })
})

describe('the ready check', () => {
  it('says who is signed in and whether the page matches, without any token', async () => {
    const same = await call('/oauth-ready?x=1', 'GET', { origin: PROD })
    expect(JSON.parse(same.body)).toEqual({ signedIn: true, email: 'pat@example.com', env: 'prod', matches: true })
    const other = await call('/oauth-ready', 'GET', { origin: STAGING })
    expect(JSON.parse(other.body)).toMatchObject({ env: 'prod', matches: false })
  })

  it('leaves every other route to the listener', async () => {
    expect((await call('/mcp', 'POST', { origin: PROD })).handled).toBe(false)
    expect((await call('/oauth-handoff/x', 'POST', { origin: PROD })).handled).toBe(false)
  })
})
