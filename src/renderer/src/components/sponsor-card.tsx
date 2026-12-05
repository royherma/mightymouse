import { JSX, useCallback, useEffect, useState } from 'react'
import { SponsorCard as SponsorCardView, type SponsorAd } from '../../../shared/ui/SponsorCard'

export interface DemoAd extends SponsorAd {
  id: string
}

export interface DemoAdsState {
  on: boolean
  ads: DemoAd[]
}

// Lives in this computer's localStorage only, shared by every app window; never synced or sent.
const KEY = 'mm.demoAds.v1'
const EMPTY: DemoAdsState = { on: false, ads: [] }

function read(): DemoAdsState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DemoAdsState> | null
    return raw ? { on: raw.on === true, ads: Array.isArray(raw.ads) ? raw.ads : [] } : EMPTY
  } catch {
    return EMPTY
  }
}

export function useDemoAds(): [DemoAdsState, (next: DemoAdsState) => string | null] {
  const [state, setState] = useState<DemoAdsState>(read)
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === KEY) setState(read())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const save = useCallback((next: DemoAdsState): string | null => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
      setState(next)
      return null
    } catch {
      return 'Out of room - remove an ad or use smaller pictures'
    }
  }, [])
  return [state, save]
}

export function newDemoAd(): DemoAd {
  return { id: crypto.randomUUID(), sponsor: '', url: '', headline: '', body: '', cta: 'Try it free', freeModel: 'Opus 5.5', logo: '', image: '' }
}

export function hostOf(url: string): string {
  try {
    return new URL(/^https?:\/\//.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function pick(ads: DemoAd[], seed: string): DemoAd | null {
  const ready = ads.filter((a) => a.sponsor.trim() !== '')
  if (ready.length === 0) return null
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0
  return ready[Math.abs(h) % ready.length]
}

export { SponsorCardView }

export function SponsorCard({ seed, className = 'mt-3', row = false }: { seed: string; className?: string; row?: boolean }): JSX.Element | null {
  const [state] = useDemoAds()
  const ad = state.on ? pick(state.ads, seed) : null
  return ad ? <div className={className}><SponsorCardView ad={ad} row={row} onOpen={(href) => void window.api.openExternal(href)} /></div> : null
}
