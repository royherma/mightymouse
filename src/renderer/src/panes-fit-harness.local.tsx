import './index.css'
import { createRoot } from 'react-dom/client'
import { AgentScreen } from './components/agent-screen'
import { SessionPanes } from './components/SessionPanes'
import './components/SessionSheet.css'
import { injectTheme } from './theme'
import type { AgentRelaySessionInfo } from '../../shared/types'

const params = new URLSearchParams(location.search)
const owner = params.get('owner') ?? 'app'
const count = Number(params.get('n') ?? 3)
const TERM_SIZES: Array<[number, number]> = [[62, 20], [41, 20], [145, 40], [40, 9], [166, 49], [62, 20]]
const sizes = new Map<string, [number, number]>()
const refs = Array.from({ length: count }, (_, i) => `pane-${i + 1}`)
refs.forEach((r, i) => sizes.set(r, owner === 'app' ? [80, 24] : TERM_SIZES[i % TERM_SIZES.length]))

const screenText = (cols: number, rows: number): string =>
  Array.from({ length: rows }, (_, y) => {
    const tag = `${String(y + 1).padStart(3, '0')}|`
    return (tag + 'x'.repeat(Math.max(0, cols - tag.length - 1)) + '#').slice(0, cols)
  }).join('\n')

const api = new Proxy(
  {
    agentRelaySessionScreen: async (ref: string) => {
      const [cols, rows] = sizes.get(ref) ?? [80, 24]
      return { text: screenText(cols, rows), cols, rows, history: 0, alt: true, streamed: true }
    },
    agentRelaySessionFit: async (ref: string, cols: number, rows: number) => {
      if (owner !== 'app') return false
      sizes.set(ref, [cols, rows])
      return true
    },
    onAgentRelaySessionScreenChanged: () => () => {}
  } as Record<string, unknown>,
  { get: (t, k: string) => t[k] ?? (k.startsWith('on') ? () => () => {} : async () => []) }
)
;(window as unknown as { api: unknown }).api = api

const sessions = refs.map((ref, i) => ({ label: ref, sessionId: ref, stated: `Pane ${i + 1}`, cwd: '/tmp', lastTurnEndedAt: Date.now() - 60_000, aiTitle: `Pane ${i + 1}` }) as unknown as AgentRelaySessionInfo)

injectTheme()
createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
    <SessionPanes
      sessions={sessions}
      loads={{}}
      onOpen={() => {}}
      renderDetail={(s, head) => (
        <div className="code-detail session-detail" data-terminal="">
          <div className="code-detail-scroll">
            <div className="session-detail-head">
              <h3 className="session-detail-title">{s.label}</h3>
              {head}
            </div>
            <div className="session-detail-terminal">
              <AgentScreen sessionRef={s.label} fill />
            </div>
          </div>
        </div>
      )}
    />
  </div>
)
