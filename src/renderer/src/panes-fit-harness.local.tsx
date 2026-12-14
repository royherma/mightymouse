import './index.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentScreen } from './components/agent-screen'
import { DIACRITICS } from './components/agent-screen-pictures'
import { SessionPanes } from './components/SessionPanes'
import './components/SessionSheet.css'
import { injectTheme } from './theme'
import type { AgentRelaySessionInfo } from '../../shared/types'

const params = new URLSearchParams(location.search)
const owner = params.get('owner') ?? 'app'
const count = Number(params.get('n') ?? 3)
const TERM_SIZES: Array<[number, number]> = [[62, 20], [41, 20], [145, 40], [40, 9], [166, 49], [62, 20]]
const sizes = new Map<string, [number, number]>()
const wants = new Map<string, [number, number]>()
const refs = Array.from({ length: count }, (_, i) => `pane-${i + 1}`)
refs.forEach((r, i) => sizes.set(r, owner === 'app' ? [80, 24] : TERM_SIZES[i % TERM_SIZES.length]))

const screenText = (cols: number, rows: number): string =>
  Array.from({ length: rows }, (_, y) => {
    const tag = `${String(y + 1).padStart(3, '0')}|`
    return (tag + 'x'.repeat(Math.max(0, cols - tag.length - 1)) + '#').slice(0, cols)
  }).join('\n')

const picture = params.get('picture') === '1'
const PIC_COLS = 40
const PIC_ROWS = 12
const mark = (n: number): string => String.fromCodePoint(DIACRITICS[n])
const pictureText = (rows: number): string =>
  Array.from({ length: rows }, (_, y) => {
    if (y === 0) return 'Read 1 file'
    const row = y - 1
    if (row === PIC_ROWS) return '  Saved /Users/pat/Desktop/Development/ShowAndTell/.claude/artifacts/kitty-pictures/clip.mp4'
    if (row === PIC_ROWS + 1) return '  Sound /Users/pat/Desktop/Development/ShowAndTell/src/renderer/src/sounds/success.wav'
    if (row >= PIC_ROWS) return y === rows - 1 ? '> next prompt' : ''
    const cells = Array.from({ length: PIC_COLS }, (_, c) => '\u{10EEEE}' + mark(row) + mark(c)).join('')
    return `  \x1b[38;5;43m${cells}\x1b[39m`
  }).join('\n')

function testCard(): string {
  const canvas = document.createElement('canvas')
  canvas.width = 400
  canvas.height = 240
  const g = canvas.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, 400, 240)
  grad.addColorStop(0, '#ff7a18')
  grad.addColorStop(1, '#3f51b5')
  g.fillStyle = grad
  g.fillRect(0, 0, 400, 240)
  g.strokeStyle = 'rgba(255,255,255,0.6)'
  for (let x = 0; x <= 400; x += 40) g.strokeRect(x, 0, 0, 240)
  for (let y = 0; y <= 240; y += 40) g.strokeRect(0, y, 400, 0)
  g.fillStyle = '#fff'
  g.font = 'bold 56px sans-serif'
  g.fillText('PICTURE', 80, 140)
  return canvas.toDataURL('image/png')
}

const api = new Proxy(
  {
    agentRelaySessionScreen: async (ref: string) => {
      const [cols, rows] = sizes.get(ref) ?? [80, 24]
      if (picture) return { text: pictureText(rows), cols, rows, history: 0, alt: true, streamed: true, images: { 43: 1 } }
      return { text: screenText(cols, rows), cols, rows, history: 0, alt: true, streamed: true }
    },
    mediaUrl: (path: string) => `/@fs${path}`,
    agentRelaySessionImage: async () => ({ src: testCard(), cols: PIC_COLS, rows: PIC_ROWS }),
    agentRelaySessionFit: async (ref: string, cols: number, rows: number, grow?: boolean) => {
      const w = window as unknown as { __fits: number }
      w.__fits = (w.__fits ?? 0) + 1
      if (owner === 'grow' && grow) {
        wants.set(ref, [cols, rows])
        const big: [number, number] = [Math.max(...[...wants.values()].map((v) => v[0])) + 3, Math.max(...[...wants.values()].map((v) => v[1])) + 2]
        refs.forEach((r) => sizes.set(r, big))
      }
      if (owner !== 'app') return false
      sizes.set(ref, [cols, rows])
      return true
    },
    onAgentRelaySessionScreenChanged: () => () => {},
    codeModelPrefs: async () => ({ favorites: [], efforts: {} }),
    codeAgentModels: async () => ({
      options: [
        { harness: 'claude', model: 'opus', label: 'Opus 5.5', reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
        { harness: 'claude', model: 'sonnet', label: 'Sonnet 5.5', reasoningEfforts: ['low', 'medium', 'high'] },
        { harness: 'codex', model: 'gpt-5.5', label: 'GPT-5.5', reasoningEfforts: ['low', 'medium', 'high'] }
      ],
      selected: { harness: 'claude', model: 'opus' },
      needsSetup: []
    })
  } as Record<string, unknown>,
  { get: (t, k: string) => t[k] ?? (k.startsWith('on') ? () => () => {} : async () => []) }
)
;(window as unknown as { api: unknown }).api = api

const fake = (ref: string, i: number, day = 'Yesterday'): AgentRelaySessionInfo =>
  ({ label: ref, sessionId: ref, stated: `Pane ${i + 1}`, cwd: '/tmp', project: { name: 'ShowAndTell' }, day, lastTurnEndedAt: Date.now() - 60_000, aiTitle: `Pane ${i + 1}` }) as unknown as AgentRelaySessionInfo
const dayOf = (s: AgentRelaySessionInfo): string => (s as unknown as { day: string }).day
const start = params.get('start') ?? 'ok'

function Panes(): React.JSX.Element {
  const [sessions, setSessions] = useState(() => refs.map((ref, i) => fake(ref, i)))
  ;(api as Record<string, unknown>).codeStartAgent = async () => {
    await new Promise((done) => setTimeout(done, 400))
    if (start === 'fail') return { ok: false, reason: 'That folder is not on this Mac.' }
    setTimeout(() => setSessions((now) => [...now, fake(`pane-${now.length + 1}`, now.length, 'Today')]), 800)
    return { ok: true, pane: '%9' }
  }
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <SessionPanes
        sessions={sessions}
        bucketOf={params.get('days') === '1' ? dayOf : undefined}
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
}

injectTheme()
createRoot(document.getElementById('root') as HTMLElement).render(<Panes />)
