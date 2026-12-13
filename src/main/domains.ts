import { CONFIG } from '../shared/config'
import type { DomainActionResult, DomainSearchItem, DomainsState } from '../shared/infra'
import { getSupabase } from './supabase'

const CALL_TIMEOUT_MS = 30_000
const DROPPED = 'The connection dropped or took too long. Nothing is broken - try again.'

const EMPTY_OFFER = {
  enabled: false,
  cap: 0,
  remaining: 0,
  allowedTlds: ['com'],
  eligible: false,
  alreadyClaimed: false,
  reason: 'signed_out'
}

async function callDomains(
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const { data } = await getSupabase().auth.getSession()
  const jwt = data.session?.access_token
  if (!jwt) {
    return { ok: false, status: 401, data: { message: 'Sign in to manage domains.' } }
  }
  try {
    const resp = await fetch(
      `${CONFIG.BILLING.EDGE_FUNCTION_URL}/${CONFIG.BILLING.SITES.DOMAINS_FN}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
      }
    )
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: resp.ok, status: resp.status, data: json }
  } catch {
    return { ok: false, status: 0, data: { message: DROPPED } }
  }
}

function errorOf(res: { data: Record<string, unknown> }): string {
  return String(res.data.message ?? res.data.error ?? DROPPED)
}

export async function listDomains(): Promise<DomainsState> {
  const res = await callDomains({ action: 'list' })
  if (!res.ok) {
    return { domains: [], routes: [], sandbox: true, offer: EMPTY_OFFER, error: errorOf(res) }
  }
  return {
    domains: (res.data.domains as DomainsState['domains']) ?? [],
    routes: (res.data.routes as DomainsState['routes']) ?? [],
    sandbox: res.data.sandbox === true,
    offer: (res.data.offer as DomainsState['offer']) ?? EMPTY_OFFER
  }
}

export async function searchDomains(
  q: string
): Promise<{ domains: DomainSearchItem[]; sandbox: boolean; error?: string }> {
  const res = await callDomains({ action: 'search', q })
  if (!res.ok) return { domains: [], sandbox: true, error: errorOf(res) }
  return {
    domains: (res.data.domains as DomainSearchItem[]) ?? [],
    sandbox: res.data.sandbox === true
  }
}

export async function claimDomain(domain: string): Promise<DomainActionResult> {
  const res = await callDomains({ action: 'claim', domain })
  if (!res.ok) {
    return {
      ok: false,
      error: errorOf(res),
      planRequired: res.status === 402 || res.data.error === 'plan_required'
    }
  }
  return {
    ok: true,
    domain: String(res.data.domain ?? domain),
    remaining: typeof res.data.remaining === 'number' ? res.data.remaining : undefined,
    sandbox: res.data.sandbox === true
  }
}

export async function attachDomain(domain: string): Promise<DomainActionResult> {
  const res = await callDomains({ action: 'attach', domain })
  if (!res.ok) {
    return {
      ok: false,
      error: errorOf(res),
      planRequired: res.status === 402 || res.data.error === 'plan_required'
    }
  }
  return {
    ok: true,
    domain: String(res.data.domain ?? domain),
    cnameTarget: typeof res.data.cnameTarget === 'string' ? res.data.cnameTarget : undefined
  }
}

export async function mapDomainHost(host: string, siteName: string): Promise<DomainActionResult> {
  const res = await callDomains({ action: 'map', host, siteName })
  if (!res.ok) return { ok: false, error: errorOf(res) }
  return {
    ok: true,
    host: String(res.data.host ?? host),
    url: String(res.data.url ?? `https://${host}`)
  }
}

export async function unmapDomainHost(host: string): Promise<DomainActionResult> {
  const res = await callDomains({ action: 'unmap', host })
  if (!res.ok) return { ok: false, error: errorOf(res) }
  return { ok: true, host: String(res.data.host ?? host) }
}
