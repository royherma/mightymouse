import { JSX, useEffect, useRef, useState, type DragEvent } from 'react'
import { ImagePlus, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { WindowFrame } from './WindowFrame'
import { Button } from './components/Button'
import { Switch } from './components/Switch'
import { inputCls } from './components/settings/settings-consts'
import { SponsorCardView, hostOf, newDemoAd, useDemoAds, type DemoAd } from './components/sponsor-card'

const PHOTO_MAX_PX = 1200
const LOGO_MAX_PX = 256
const BODY_MAX_CHARS = 110
const LOGO_SERVICE = 'https://www.google.com/s2/favicons?sz=128&domain='

const EXAMPLES: Omit<DemoAd, 'id' | 'logo' | 'image'>[] = [
  { sponsor: 'Vercel', url: 'vercel.com', headline: 'Ship what your agent builds in one push', body: 'Free hosting for your side projects.', cta: 'Deploy free', freeModel: 'Opus 5.5' },
  { sponsor: 'Supabase', url: 'supabase.com', headline: 'Build in a weekend, scale to millions', body: 'A full Postgres database for every project.', cta: 'Start free', freeModel: 'Opus 5.5' },
  { sponsor: 'Cloudflare', url: 'cloudflare.com', headline: 'Run your agent close to every user', body: 'Workers, storage and AI on one network.', cta: 'Start building', freeModel: 'Opus 5.5' },
  { sponsor: 'Stripe', url: 'stripe.com', headline: 'Take payments this afternoon', body: 'Add checkout to the app your agent just made.', cta: 'Get started', freeModel: 'Opus 5.5' },
  { sponsor: 'OpenRouter', url: 'openrouter.ai', headline: 'Every AI model, one key', body: 'Switch models without changing a line of code.', cta: 'Get a key', freeModel: 'GLM 5.2' },
  { sponsor: 'Fireworks AI', url: 'fireworks.ai', headline: 'Open models at full speed', body: 'Run the best open models on fast, cheap hardware.', cta: 'Try it free', freeModel: 'DeepSeek V4' },
  { sponsor: 'Cerebras', url: 'cerebras.ai', headline: 'The fastest AI in the world', body: 'Whole answers in the blink of an eye.', cta: 'Try it free', freeModel: 'GLM 5.2' },
  { sponsor: 'Raycast', url: 'raycast.com', headline: 'Your shortcut to everything', body: 'A faster way to run your computer.', cta: 'Download free', freeModel: '' }
]

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

async function shrink(src: string, max: number, type: 'image/jpeg' | 'image/png'): Promise<string> {
  const img = new Image()
  // img.decode() never settles while the window is hidden; onload does.
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = src
  })
  const longest = Math.max(img.naturalWidth, img.naturalHeight) || max
  const scale = src.startsWith('data:image/svg') ? max / longest : Math.min(1, max / longest)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((img.naturalWidth || max) * scale)
  canvas.height = Math.round((img.naturalHeight || max) * scale)
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(type, 0.85)
}

async function localImage(path: string, max: number, type: 'image/jpeg' | 'image/png'): Promise<string> {
  const blob = await (await fetch(window.api.mediaUrl(path))).blob()
  return shrink(await readAsDataUrl(blob), max, type)
}

async function readSite(url: string): Promise<{ site: string; title: string; description: string; image: string; logo: string } | null> {
  const [p, mark] = await Promise.all([
    window.api.linkPreview(url).catch(() => null),
    window.api.linkPreview(LOGO_SERVICE + encodeURIComponent(hostOf(url))).catch(() => null)
  ])
  if (!p) return null
  const logoPath = p.logo ?? (mark?.isImage && mark.image ? mark.image : p.icon)
  const [image, logo] = await Promise.all([
    p.image ? localImage(p.image, PHOTO_MAX_PX, 'image/jpeg').catch(() => '') : Promise.resolve(''),
    logoPath ? localImage(logoPath, LOGO_MAX_PX, 'image/png').catch(() => '') : Promise.resolve('')
  ])
  return { site: p.site, title: (p.title ?? '').trim(), description: p.description ?? '', image, logo }
}

function companyName(site: string): string {
  if (!site.includes('.')) return site
  const word = site.split('.')[0]
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }): JSX.Element {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-on-surface">{label}</span>
      {children}
      {hint && <span className="block text-micro text-muted">{hint}</span>}
    </label>
  )
}

function PictureBox({
  label,
  hint,
  value,
  round,
  onFile
}: {
  label: string
  hint: string
  value: string
  round?: boolean
  onFile: (file: File) => void
}): JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const onDrop = (e: DragEvent): void => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (file?.type.startsWith('image/')) onFile(file)
  }
  return (
    <div className="space-y-1">
      <span className="text-xs font-semibold text-on-surface">{label}</span>
      <Button
        variant="bare"
        title={hint}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        className={`flex w-full items-center justify-center overflow-hidden border border-dashed border-surface3 bg-surface2 text-muted transition-colors hover:border-accent hover:text-on-surface ${round ? 'h-20 rounded-xl' : 'h-20 rounded-lg'}`}
      >
        {value ? (
          <img src={value} alt="" className={round ? 'h-16 w-16 rounded-lg bg-white object-contain p-1' : 'h-full w-full object-cover'} />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs">
            <ImagePlus size={18} />
            Drop a picture or click
          </span>
        )}
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onFile(file)
          e.target.value = ''
        }}
      />
    </div>
  )
}

export function DemoAdsApp(): JSX.Element {
  const [state, save] = useDemoAds()
  const [selectedId, setSelectedId] = useState<string | null>(state.ads[0]?.id ?? null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const ad = state.ads.find((a) => a.id === selectedId) ?? state.ads[0] ?? null

  const commit = (ads: DemoAd[], on = state.on): void => setNote(save({ on, ads }) ?? '')
  const patch = (id: string, change: Partial<DemoAd>): void =>
    commit(state.ads.map((a) => (a.id === id ? { ...a, ...change } : a)))

  const add = (): void => {
    const next = newDemoAd()
    commit([...state.ads, next], state.ads.length === 0 ? true : state.on)
    setSelectedId(next.id)
  }

  const remove = (id: string): void => {
    const ads = state.ads.filter((a) => a.id !== id)
    commit(ads)
    setSelectedId(ads[0]?.id ?? null)
  }

  const setPicture = async (id: string, key: 'image' | 'logo', file: File): Promise<void> => {
    try {
      const url = await readAsDataUrl(file)
      patch(id, { [key]: await shrink(url, key === 'image' ? PHOTO_MAX_PX : LOGO_MAX_PX, key === 'image' ? 'image/jpeg' : 'image/png') })
    } catch {
      setNote('That picture could not be read - try a PNG or JPG')
    }
  }

  const addExamples = async (): Promise<void> => {
    setBusy(true)
    setNote(`Loading ${EXAMPLES.length} example companies…`)
    try {
      const have = new Set(state.ads.map((a) => hostOf(a.url)))
      const fresh = await Promise.all(
        EXAMPLES.filter((e) => !have.has(e.url)).map(async (e) => {
          const site = await readSite(`https://${e.url}`)
          return { ...e, id: crypto.randomUUID(), image: site?.image ?? '', logo: site?.logo ?? '' }
        })
      )
      const ads = [...state.ads, ...fresh]
      setNote(save({ on: true, ads }) ?? `Added ${fresh.length} companies - open a chat to see them`)
      if (fresh[0]) setSelectedId(fresh[0].id)
    } finally {
      setBusy(false)
    }
  }

  const autoFilled = useRef(false)
  useEffect(() => {
    if (autoFilled.current || state.ads.length > 0) return
    autoFilled.current = true
    void addExamples()
  })

  const fillFromSite = async (target: DemoAd): Promise<void> => {
    const url = /^https?:\/\//.test(target.url) ? target.url : `https://${target.url.trim()}`
    setBusy(true)
    setNote(`Reading ${hostOf(url)}…`)
    try {
      const p = await readSite(url)
      if (!p) {
        setNote(`Could not read ${hostOf(url)} - add the pictures by hand`)
        return
      }
      const { image, logo } = p
      const body = (p.description ?? '').trim()
      patch(target.id, {
        sponsor: target.sponsor || companyName(p.site),
        headline: target.headline || p.title,
        body: target.body || (body.length > BODY_MAX_CHARS ? `${body.slice(0, BODY_MAX_CHARS - 1).trimEnd()}…` : body),
        image: image || target.image,
        logo: logo || target.logo
      })
      setNote(image ? `Filled from ${hostOf(url)}` : `Filled from ${hostOf(url)} - it has no share photo, drop one in`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <WindowFrame title="Demo ads">
      <div className="flex items-center gap-4 border-b border-surface3 px-6 py-3">
        <Switch on={state.on} onChange={(on) => commit(state.ads, on)} label="Show demo ads in chat" />
        <div className="min-w-0 flex-1">
          <div className="text-md font-semibold">Show demo ads in chat</div>
          <div className="text-xs text-muted">
            Only on this computer. A sponsor card shows under the newest chat answer. Nobody else sees these.
          </div>
        </div>
        <Button variant="secondary" className="inline-flex items-center gap-1.5" disabled={busy} onClick={() => void addExamples()} title="Add Vercel, Supabase, Stripe and 5 more, with their real logos and photos">
          <Sparkles size={14} />
          {busy ? 'Loading…' : 'Add example companies'}
        </Button>
        <Button variant="primary" onClick={add}>
          <Plus size={14} />
          Add company
        </Button>
      </div>

      {state.ads.length === 0 || !ad ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-24 text-center">
          <div className="text-lg font-bold">{busy ? 'Loading Vercel, Supabase, Stripe and 5 more…' : 'Show a company what its ad looks like in MightyMouse'}</div>
          <p className="max-w-md text-sm text-muted">
            Add a company, paste its website, and we pull its logo, photo and tagline. Then open a chat and show them.
          </p>
          <Button variant="primary" onClick={add}>
            <Plus size={14} />
            Add your first company
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[220px_minmax(320px,1fr)_minmax(380px,1.2fr)] gap-5 px-6 py-5">
          <div className="space-y-1.5">
            {state.ads.map((a) => (
              <div key={a.id} className="group/row flex items-center gap-1">
                <Button
                  variant="bare"
                  onClick={() => setSelectedId(a.id)}
                  title="Edit this ad"
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${a.id === ad.id ? 'bg-accent-wash text-on-surface' : 'hover:bg-surface2'}`}
                >
                  {a.logo ? (
                    <img src={a.logo} alt="" className="h-7 w-7 shrink-0 rounded-md bg-white object-contain p-0.5" />
                  ) : (
                    <span className="h-7 w-7 shrink-0 rounded-md bg-surface3" />
                  )}
                  <span className="truncate text-sm font-semibold">{a.sponsor || 'New company'}</span>
                </Button>
                <Button variant="icon" title={`Delete ${a.sponsor || 'this ad'}`} onClick={() => remove(a.id)} className="opacity-0 group-hover/row:opacity-100">
                  <Trash2 size={13} />
                </Button>
              </div>
            ))}
          </div>

          <div className="space-y-3">
            <Field label="Website" hint="Paste it and press Fill - we grab the logo, photo and tagline">
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  placeholder="vercel.com"
                  value={ad.url}
                  onChange={(e) => patch(ad.id, { url: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && ad.url.trim() && void fillFromSite(ad)}
                />
                <Button variant="secondary" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap" disabled={busy || ad.url.trim() === ''} onClick={() => void fillFromSite(ad)} title="Pull the logo, photo and tagline from this website">
                  <Wand2 size={13} />
                  {busy ? 'Reading…' : 'Fill'}
                </Button>
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Company name">
                <input className={inputCls} value={ad.sponsor} onChange={(e) => patch(ad.id, { sponsor: e.target.value })} />
              </Field>
              <Field label="Free model line" hint="Leave empty to hide it">
                <input className={inputCls} placeholder="Opus 5.5" value={ad.freeModel} onChange={(e) => patch(ad.id, { freeModel: e.target.value })} />
              </Field>
            </div>
            <Field label="Headline">
              <input className={inputCls} value={ad.headline} onChange={(e) => patch(ad.id, { headline: e.target.value })} />
            </Field>
            <Field label="One line under it">
              <input className={inputCls} value={ad.body} onChange={(e) => patch(ad.id, { body: e.target.value })} />
            </Field>
            <Field label="Button text">
              <input className={inputCls} value={ad.cta} onChange={(e) => patch(ad.id, { cta: e.target.value })} />
            </Field>
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <PictureBox label="Photo" hint="The big picture on the card" value={ad.image} onFile={(f) => void setPicture(ad.id, 'image', f)} />
              <PictureBox label="Logo" hint="Square logo, sits on the photo" value={ad.logo} round onFile={(f) => void setPicture(ad.id, 'logo', f)} />
            </div>
            {note && <div className="text-xs text-muted">{note}</div>}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">How it looks in chat</div>
            <div className="rounded-xl bg-surface2/60 p-4">
              <div className="mb-3 max-w-[85%] rounded-lg bg-surface1 px-4 py-3 text-sm text-on-surface">
                Done - I cleaned up the landing page and pushed it live.
              </div>
              <SponsorCardView ad={{ ...ad, sponsor: ad.sponsor || 'Company name' }} onOpen={(href) => void window.api.openExternal(href)} />
            </div>
          </div>
        </div>
      )}
    </WindowFrame>
  )
}
