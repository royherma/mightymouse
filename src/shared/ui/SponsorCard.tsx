import type { JSX } from 'react'
import { ArrowUpRight, Sparkles } from 'lucide-react'

export interface SponsorAd {
  sponsor: string
  url: string
  headline: string
  body: string
  cta: string
  freeModel: string
  logo: string
  image: string
}

export function sponsorHref(url: string): string {
  return /^https?:\/\//.test(url) ? url : `https://${url}`
}

export function SponsorCard({ ad, onOpen, row = false }: { ad: SponsorAd; onOpen: (href: string) => void; row?: boolean }): JSX.Element {
  const open = (): void => {
    if (ad.url.trim()) onOpen(sponsorHref(ad.url.trim()))
  }
  if (row) return <SponsorRow ad={ad} open={open} />
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      className="group/ad w-full max-w-[520px] cursor-pointer overflow-hidden rounded-xl border border-surface3 bg-surface1 shadow-sm outline-none transition-all hover:-translate-y-px hover:border-accent/50 hover:shadow-md focus-visible:shadow-focus"
    >
      <div className="relative aspect-[1.91/1] w-full overflow-hidden bg-surface2">
        {ad.image ? (
          <img src={ad.image} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover/ad:scale-[1.03]" />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-accent/40 via-surface2 to-surface3" />
        )}
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent" />
        <div className="absolute bottom-3 left-3 flex items-center gap-2">
          {ad.logo && <img src={ad.logo} alt="" className="h-8 w-8 rounded-lg bg-white object-contain p-1 shadow" />}
          <span className="text-md font-bold text-white drop-shadow">{ad.sponsor}</span>
        </div>
        <span className="absolute right-3 top-3 rounded-full bg-black/55 px-2 py-0.5 text-micro font-semibold uppercase tracking-wide text-white">
          Sponsored
        </span>
      </div>
      <div className="space-y-1.5 px-4 py-3">
        {ad.freeModel.trim() !== '' && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-accent">
            <Sparkles size={12} />
            {ad.freeModel} is free today, thanks to {ad.sponsor}
          </div>
        )}
        {ad.headline.trim() !== '' && <div className="text-mlg font-bold leading-snug text-on-surface">{ad.headline}</div>}
        <div className="flex items-end justify-between gap-3">
          <p className="text-sm leading-relaxed text-muted">{ad.body}</p>
          {ad.cta.trim() !== '' && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-on-accent transition-transform group-hover/ad:translate-x-0.5">
              {ad.cta}
              <ArrowUpRight size={12} />
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function SponsorRow({ ad, open }: { ad: SponsorAd; open: () => void }): JSX.Element {
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      className="group/ad flex w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-surface3 bg-surface1 p-2 pr-3 outline-none transition-all hover:border-accent/50 hover:shadow-md focus-visible:shadow-focus"
    >
      <div className="relative h-[72px] w-[136px] shrink-0 overflow-hidden rounded-lg bg-surface2">
        {ad.image ? (
          <img src={ad.image} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover/ad:scale-[1.05]" />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-accent/40 via-surface2 to-surface3" />
        )}
        {ad.logo && <img src={ad.logo} alt="" className="absolute bottom-1.5 left-1.5 h-6 w-6 rounded-md bg-white object-contain p-0.5 shadow" />}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5 text-micro font-semibold text-muted">
          <span className="uppercase tracking-wide">Sponsored</span>
          {ad.freeModel.trim() !== '' && (
            <span className="flex min-w-0 items-center gap-1 truncate text-accent">
              <Sparkles size={11} className="shrink-0" />
              {ad.freeModel} free today, thanks to {ad.sponsor}
            </span>
          )}
        </div>
        <div className="truncate text-md font-bold text-on-surface">{ad.headline || ad.sponsor}</div>
        <div className="truncate text-sm text-muted">{ad.body}</div>
      </div>
      {ad.cta.trim() !== '' && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-on-accent transition-transform group-hover/ad:translate-x-0.5">
          {ad.cta}
          <ArrowUpRight size={12} />
        </span>
      )}
    </div>
  )
}
