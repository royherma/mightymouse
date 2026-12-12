import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PlanLogins } from './components/settings/PlanLogins'
import { cardCls } from './components/settings/settings-consts'
import { CONTENT_WIDTH_PX } from './components/settings/registry'
import type { PlanLogin, PlanWindow } from '../../shared/plan-logins'
import { injectTheme } from './theme'

const HOUR = 60 * 60_000
const today3pm = new Date().setHours(15, 0, 0, 0)
const win = (name: PlanWindow['name'], usedPct: number, resetsAt: number): PlanWindow => ({ name, usedPct, resetsAt })
const login = (over: Partial<PlanLogin> & { id: string; email: string }): PlanLogin => ({
  backend: 'claude',
  plan: 'max',
  dir: null,
  windows: [],
  checkedAt: Date.now(),
  limitedUntil: null,
  ...over
})

const LOGINS: PlanLogin[] = [
  login({ id: 'a', email: 'lots-left@example.com', windows: [win('five_hour', 0, today3pm), win('week', 12, Date.now() + 4 * 24 * HOUR)] }),
  login({ id: 'b', email: 'used-up@example.com', windows: [win('five_hour', 100, today3pm), win('week', 100, Date.now() + 6 * 24 * HOUR)] }),
  login({ id: 'c', email: 'halfway@example.com', backend: 'codex', plan: 'plus', windows: [win('five_hour', 85, Date.now() + 2 * HOUR), win('week', 47, Date.now() + 2 * 24 * HOUR + 30 * 60_000)] })
]

;(window as unknown as { api: unknown }).api = {
  planLoginsList: async () => LOGINS,
  planLoginsCheck: async () => LOGINS,
  planAntigravity: async () => []
}

injectTheme()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div style={{ maxWidth: CONTENT_WIDTH_PX, padding: 24 }}>
      <div className={cardCls}>
        <PlanLogins />
      </div>
    </div>
  </StrictMode>
)
