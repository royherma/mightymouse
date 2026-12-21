import { useCallback, useEffect, useMemo, useState } from 'react'
import type { JSX } from 'react'
import { Check, Globe, Loader2, Search, X } from 'lucide-react'
import type { DomainSearchItem, DomainsState } from '../../../shared/infra'
import { Button } from './Button'
import { usePostNotice } from './SidebarNotices'

type Mode = 'closed' | 'claim' | 'map'

export function CustomDomainBar({ siteName }: { siteName: string }): JSX.Element | null {
  const [state, setState] = useState<DomainsState | null>(null)
  const [mode, setMode] = useState<Mode>('closed')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DomainSearchItem[]>([])
  const [selectedDomain, setSelectedDomain] = useState('')
  const [subdomain, setSubdomain] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [planRequired, setPlanRequired] = useState(false)

  const refresh = useCallback(async () => {
    const next = await window.api.infra.domainsList()
    setState(next)
    setSelectedDomain((cur) => cur || next.domains[0]?.domain || '')
  }, [])

  useEffect(() => {
    let alive = true
    void window.api.infra.domainsList().then((next) => {
      if (!alive) return
      setState(next)
      setSelectedDomain((cur) => cur || next.domains[0]?.domain || '')
    })
    return () => {
      alive = false
    }
  }, [])

  if (!state) return null

  const siteRoutes = state.routes.filter((r) => r.site_name === siteName)
  const waiting = new Set(
    state.domains.filter((d) => d.status === 'pending_approval').map((d) => d.domain)
  )

  const runSearch = async (): Promise<void> => {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return
    setBusy('search')
    setError(null)
    setPlanRequired(false)
    const res = await window.api.infra.domainsSearch(q)
    setBusy(null)
    if (res.error) {
      setError(res.error)
      return
    }
    setResults(res.domains)
  }

  const runClaim = async (domain: string): Promise<void> => {
    setBusy(`claim:${domain}`)
    setError(null)
    setPlanRequired(false)
    const res = await window.api.infra.domainsClaim(domain)
    if (!res.ok) {
      setBusy(null)
      setError(res.error ?? 'Could not claim domain.')
      setPlanRequired(res.planRequired === true)
      return
    }
    const mapped = await window.api.infra.domainsMap(domain, siteName)
    setBusy(null)
    if (!mapped.ok) setError(mapped.error ?? 'Domain claimed, but mapping failed.')
    setMode('closed')
    setResults([])
    setQuery('')
    await refresh()
  }

  const runMap = async (): Promise<void> => {
    const base = selectedDomain || state.domains[0]?.domain
    if (!base) return
    const sub = subdomain
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
    const host = sub ? `${sub}.${base}` : base
    setBusy('map')
    setError(null)
    const res = await window.api.infra.domainsMap(host, siteName)
    setBusy(null)
    if (!res.ok) {
      setError(res.error ?? 'Could not connect that address.')
      return
    }
    setSubdomain('')
    setMode('closed')
    await refresh()
  }

  const runUnmap = async (host: string): Promise<void> => {
    setBusy(`unmap:${host}`)
    setError(null)
    const res = await window.api.infra.domainsUnmap(host)
    setBusy(null)
    if (!res.ok) {
      setError(res.error ?? 'Could not disconnect that address.')
      return
    }
    await refresh()
  }

  const offer = state.offer
  const freeLabel =
    offer.enabled && offer.remaining > 0 && !offer.alreadyClaimed
      ? `Claim free domain (${offer.remaining} left)`
      : 'Use your own domain'

  return (
    <div className="infra-publish-line" style={{ flexWrap: 'wrap', gap: 6 }}>
      {siteRoutes.map((r) => (
        <span key={r.host} className="infra-publish-line">
          <Globe size={12} />
          <Button
            variant="bare"
            className="infra-publish-link"
            data-broadcast-sensitive=""
            onClick={() => void window.api.openExternal(`https://${r.host}`)}
          >
            {r.host}
          </Button>
          {waiting.has(r.domain) && (
            <span className="infra-publish-suffix">Ready within 12 hours</span>
          )}
          <Button
            variant="ghost"
            disabled={!!busy}
            onClick={() => void runUnmap(r.host)}
            title="Disconnect domain"
          >
            <X size={11} />
          </Button>
        </span>
      ))}

      {mode === 'closed' && (
        <>
          {state.domains.length > 0 && (
            <Button variant="ghost" disabled={!!busy} onClick={() => setMode('map')}>
              <Globe size={12} /> Use subdomain on {state.domains[0].domain}
            </Button>
          )}
          {!offer.alreadyClaimed && offer.enabled && offer.remaining > 0 && (
            <Button variant="ghost" disabled={!!busy} onClick={() => setMode('claim')}>
              <Globe size={12} /> {freeLabel}
            </Button>
          )}
        </>
      )}

      {mode === 'map' && state.domains.length > 0 && (
        <div className="infra-publish-line">
          <input
            value={subdomain}
            placeholder="subdomain (optional)"
            maxLength={40}
            disabled={!!busy}
            aria-label="Subdomain prefix"
            onChange={(e) => setSubdomain(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runMap()
            }}
          />
          <span className="infra-publish-suffix">.{selectedDomain || state.domains[0].domain}</span>
          <Button disabled={!!busy} onClick={() => void runMap()}>
            {busy === 'map' ? <Loader2 size={12} data-spin="" /> : null}
            Connect
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => setMode('closed')}>
            Cancel
          </Button>
        </div>
      )}

      {mode === 'claim' && (
        <div className="infra-publish-line" style={{ flexWrap: 'wrap', gap: 6 }}>
          <input
            value={query}
            placeholder="yourbrand"
            maxLength={40}
            disabled={!!busy}
            aria-label="Search for a domain"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runSearch()
            }}
          />
          <Button disabled={!!busy || query.trim().length < 2} onClick={() => void runSearch()}>
            {busy === 'search' ? <Loader2 size={12} data-spin="" /> : <Search size={12} />}
            Search
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => setMode('closed')}>
            Cancel
          </Button>
          {state.sandbox && <span className="infra-publish-suffix">Sandbox mode</span>}
          {results.length > 0 && (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {results.slice(0, 5).map((item) => (
                <div key={item.domain} className="infra-publish-line">
                  <span>{item.domain}</span>
                  <span className="infra-publish-suffix">
                    {item.freeEligible
                      ? 'Free (year 1)'
                      : item.costCents > 0
                        ? `$${(item.costCents / 100).toFixed(2)}/yr`
                        : 'Unavailable'}
                  </span>
                  {item.freeEligible && (
                    <Button disabled={!!busy} onClick={() => void runClaim(item.domain)}>
                      {busy === `claim:${item.domain}` ? (
                        <Loader2 size={12} data-spin="" />
                      ) : (
                        <Check size={12} />
                      )}
                      Claim free
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="infra-publish-line keys-sheet-err" style={{ width: '100%' }}>
          {error}
          {planRequired && (
            <Button variant="ghost" onClick={() => void window.api.openUpgradeWindow('settings')}>
              See plans
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export function FreeDomainNotice({ onOpenInfra }: { onOpenInfra: () => void }): null {
  const [remaining, setRemaining] = useState<number | null>(null)

  useEffect(() => {
    const fn = window.api?.infra?.domainsList
    if (!fn) return
    let alive = true
    void fn()
      .then((res) => {
        if (!alive) return
        const { offer } = res
        if (offer.enabled && offer.eligible && !offer.alreadyClaimed && offer.remaining > 0) {
          setRemaining(offer.remaining)
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const notice = useMemo(
    () =>
      remaining !== null
        ? {
            id: 'free-domain-100',
            version: '100',
            title: 'Claim your free domain',
            detail: `${remaining} of 100 left (.com, .dev, .app)`,
            action: { label: 'Claim', run: onOpenInfra }
          }
        : null,
    [remaining, onOpenInfra]
  )
  usePostNotice(notice)
  return null
}
