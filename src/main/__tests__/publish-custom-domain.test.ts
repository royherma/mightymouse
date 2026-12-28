import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ jwt: 'jwt' as string | undefined }))

vi.mock('../supabase', () => ({
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: h.jwt ? { access_token: h.jwt } : null } }) } })
}))
vi.mock('../store/mighty', () => ({ MIGHTY: { getProject: () => null } }))

import { PUBLISH_HANDLERS } from '../publish'
import { claimDomain, listDomains } from '../domains'

let folder: string
let mapCalls: Array<Record<string, unknown>>
let domainsReply: () => Response

beforeEach(() => {
  h.jwt = 'jwt'
  folder = mkdtempSync(join(tmpdir(), 'mm-domain-'))
  writeFileSync(join(folder, 'index.html'), '<h1>hi</h1>')
  mapCalls = []
  domainsReply = () => Response.json({ ok: true, host: 'pitch.acme.com', url: 'https://pitch.acme.com' })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/domains')) {
      mapCalls.push(JSON.parse(String(init?.body)))
      return domainsReply()
    }
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    if (body?.action === 'publish') return Response.json({ url: 'https://my-shop.mightymouse.app', uploadUrl: 'https://up.test', token: 't' })
    return Response.json({ ok: true })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(folder, { recursive: true, force: true })
})

describe('an agent publishing to a custom domain', () => {
  const publishTo = (host?: string): Promise<{ content: Array<{ text?: string }>; isError?: boolean }> =>
    (PUBLISH_HANDLERS.publish_site.run as unknown as (a: object) => ReturnType<typeof publishTo>)({ folder, name: 'my-shop', host, user_asked: true })

  it('connects the published name to the host and hands back the custom address', async () => {
    const out = await publishTo(' Pitch.Acme.com ')
    expect(mapCalls).toEqual([{ action: 'map', host: 'pitch.acme.com', siteName: 'my-shop' }])
    expect(out.isError).toBeUndefined()
    expect(out.content[0].text).toContain('Online at https://pitch.acme.com ')
  })

  it('a refused host is an error that still gives the address that works', async () => {
    domainsReply = () => Response.json({ error: 'domain_not_owned', message: 'Claim or connect that domain first.' }, { status: 403 })
    const out = await publishTo('pitch.acme.com')
    expect(out.isError).toBe(true)
    expect(out.content[0].text).toContain('https://my-shop.mightymouse.app')
    expect(out.content[0].text).toContain('Claim or connect that domain first.')
  })

  it('without a host no domain is touched', async () => {
    const out = await publishTo()
    expect(out.isError).toBeUndefined()
    expect(out.content[0].text).toContain('Online at https://my-shop.mightymouse.app ')
    expect(mapCalls).toEqual([])
  })
})

describe('the domain calls from the app', () => {
  it('a claim that needs a plan says so, so the app can offer the plans', async () => {
    domainsReply = () => Response.json({ error: 'plan_required', message: 'A free domain comes with any paid plan.' }, { status: 402 })
    expect(await claimDomain('acme.com')).toEqual({ ok: false, error: 'A free domain comes with any paid plan.', planRequired: true })
  })

  it('a claim refused for another reason does not send the user to the plans', async () => {
    domainsReply = () => Response.json({ error: 'cap_reached', message: 'All free domain spots in this batch are claimed.' }, { status: 403 })
    expect(await claimDomain('acme.com')).toMatchObject({ ok: false, planRequired: false })
  })

  it('signed out: nothing is sent and no free offer is shown', async () => {
    h.jwt = undefined
    expect(await listDomains()).toMatchObject({ domains: [], offer: { enabled: false, eligible: false }, error: 'Sign in to manage domains.' })
    expect(mapCalls).toEqual([])
  })
})
