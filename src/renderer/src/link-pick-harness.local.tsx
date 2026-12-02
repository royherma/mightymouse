import './index.css'
import { useEffect, useState, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Markdown } from './components/Markdown'
import { takeRailUrl, useRailHost } from './hooks/useRailMode'
import { injectTheme } from './theme'

const ANSWER = ['Preview is live at `https://example.com/preview`', '', 'Docs: [the guide](https://example.com/guide)'].join('\n')

function Harness(): ReactElement {
  const [railOpens, setRailOpens] = useState<string[]>([])
  const [target, setTarget] = useState('')
  useRailHost(() => {
    const url = takeRailUrl()
    if (url) setRailOpens((all) => [...all, url])
  })
  useEffect(() => {
    const tick = setInterval(() => void window.api.mighty.getSettings().then((s) => setTarget(s.linksOpenIn)), 200)
    return () => clearInterval(tick)
  }, [])
  useEffect(() => {
    ;(window as unknown as { __railOpens: string[] }).__railOpens = railOpens
  }, [railOpens])
  return (
    <div style={{ padding: 32, maxWidth: 720, fontSize: 15 }}>
      <Markdown>{ANSWER}</Markdown>
      <p data-testid="target">Links open in: {target}</p>
      <p data-testid="rail">Opened in the Browser tab: {railOpens.length ? railOpens.join(', ') : 'none'}</p>
    </div>
  )
}

injectTheme()
createRoot(document.getElementById('root') as HTMLElement).render(<Harness />)
