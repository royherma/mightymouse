import { useEffect, useState } from 'react'
import { getFavicon } from '../components/AppIcon'

export function useFavicon(site: string | undefined): string | null {
  const [found, setFound] = useState<{ site: string; src: string } | null>(null)
  useEffect(() => {
    if (!site) return
    let live = true
    void getFavicon(site).then((path) => {
      if (live && path) setFound({ site, src: window.api.mediaUrl(path) })
    })
    return () => {
      live = false
    }
  }, [site])
  return found && found.site === site ? found.src : null
}
