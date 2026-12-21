import { createContext, memo, useCallback, useContext, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, MessageSquare } from 'lucide-react'
import { Button } from '../components/Button'
import { useSharedFlag } from '../components/ViewModeMenu'
import { CONFIG } from '../../../shared/config'
import { LOCAL_BACKEND, MLX_BACKEND } from '../../../shared/model-label'
import type { SendRoute } from '../../../shared/talk'
import { hasRealExchange, type MightyProject, type MightySession, type MightyTurn } from '../../../shared/types'
import { timeAgo } from './mighty-shared'

const ONE_APP_KEY = 'mm.oneApp'
const HOME_PREFIX = 'home:'

export const LOOSE_CHATS = 'chats:loose'
export const PINNED_CHATS = 'chats:pinned'
export const ARCHIVED_CHATS = 'chats:archived'
export const homeChats = (projectId: string): string => `${HOME_PREFIX}${projectId}`

export type ChatRequest = { projectId?: string; message?: string; paths?: string[] }
export type AgentRequest = { projectId?: string; message: string; paths: string[] }
type ListView = { query: string; archived: boolean }
type Counts = Record<string, number>

export type OneApp = {
  slots: Record<string, HTMLElement>
  slotRef: (id: string) => (el: HTMLElement | null) => void
  counts: Counts
  setCounts: (next: Counts) => void
  view: ListView
  setView: (next: ListView) => void
  chatRequest: ChatRequest | null
  askChat: (request: ChatRequest) => void
  takeChat: () => void
  agentRequest: AgentRequest | null
  askAgent: (request: AgentRequest) => void
  takeAgent: () => void
}

const OneAppContext = createContext<OneApp | null>(null)

export const useOneApp = (): OneApp | null => useContext(OneAppContext)

export const useOneAppSwitch = (): [boolean, (next: boolean) => void] => useSharedFlag(ONE_APP_KEY, false)

const sameCounts = (a: Counts, b: Counts): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}

export function OneAppProvider({ on, children }: { on: boolean; children: ReactNode }): JSX.Element {
  const [slots, setSlots] = useState<Record<string, HTMLElement>>({})
  const [counts, setCountsState] = useState<Counts>({})
  const [view, setViewState] = useState<ListView>({ query: '', archived: false })
  const [chatRequest, setChatRequest] = useState<ChatRequest | null>(null)
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null)
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>())

  const slotRef = useCallback((id: string) => {
    const known = refs.current.get(id)
    if (known) return known
    const ref = (el: HTMLElement | null): void =>
      setSlots((prev) => {
        if (el) return prev[id] === el ? prev : { ...prev, [id]: el }
        const next = { ...prev }
        delete next[id]
        return next
      })
    refs.current.set(id, ref)
    return ref
  }, [])
  const setCounts = useCallback((next: Counts) => setCountsState((prev) => (sameCounts(prev, next) ? prev : next)), [])
  const setView = useCallback(
    (next: ListView) =>
      setViewState((prev) => (prev.query === next.query && prev.archived === next.archived ? prev : next)),
    []
  )
  const takeChat = useCallback(() => setChatRequest(null), [])
  const takeAgent = useCallback(() => setAgentRequest(null), [])

  const value = useMemo<OneApp>(
    () => ({ slots, slotRef, counts, setCounts, view, setView, chatRequest, askChat: setChatRequest, takeChat, agentRequest, askAgent: setAgentRequest, takeAgent }),
    [slots, slotRef, counts, setCounts, view, setView, chatRequest, takeChat, agentRequest, takeAgent]
  )
  return <OneAppContext.Provider value={on ? value : null}>{children}</OneAppContext.Provider>
}

export async function pickSendRoute(message: string, project: MightyProject | undefined): Promise<SendRoute> {
  const inProject = Boolean(project?.repoFolder)
  try {
    const backend = project?.defaultBackend ?? (await window.api.settingsGetPrefs()).backend
    if (!backend || backend === LOCAL_BACKEND || backend === MLX_BACKEND) return 'chat'
    if (message.trim() === '') return inProject ? 'agent' : 'chat'
    return await window.api.mighty.sendRoute(message, inProject)
  } catch {
    return inProject ? 'agent' : 'chat'
  }
}

const HANDOFF_CHARS = 12_000

export function chatHandoff(turns: MightyTurn[]): Pick<AgentRequest, 'message' | 'paths'> {
  const said = turns.map((t) => [`Me: ${t.q}`, t.a.trim() && `You: ${t.a.trim()}`].filter(Boolean).join('\n\n')).join('\n\n')
  return {
    message: `${CONFIG.UI_LABELS.ONE_APP_HANDOFF}\n\n${said.slice(-HANDOFF_CHARS)}`,
    paths: [...new Set(turns.flatMap((t) => t.sources ?? []))]
  }
}

export function groupChats(
  sessions: MightySession[],
  projects: MightyProject[],
  keep: (s: MightySession) => boolean
): Record<string, MightySession[]> {
  const open = new Set(projects.filter((p) => !p.archived).map((p) => p.id))
  const groups: Record<string, MightySession[]> = {}
  for (const s of sessions) {
    if (!keep(s)) continue
    const id = s.pinned ? PINNED_CHATS : !s.projectId ? LOOSE_CHATS : open.has(s.projectId) ? s.projectId : null
    if (id) (groups[id] ??= []).push(s)
  }
  return groups
}

export const HomeChats = memo(function HomeChats({
  one,
  sessions,
  onOpen
}: {
  one: OneApp
  sessions: MightySession[]
  onOpen: (id: string) => void
}): JSX.Element {
  const byProject = useMemo(() => {
    const map = new Map<string, MightySession[]>()
    for (const s of sessions) {
      if (!s.projectId || s.archived || !hasRealExchange(s)) continue
      const list = map.get(s.projectId)
      if (list) list.push(s)
      else map.set(s.projectId, [s])
    }
    return map
  }, [sessions])
  return (
    <>
      {Object.entries(one.slots).map(([slot, el]) => {
        if (!slot.startsWith(HOME_PREFIX)) return null
        const projectId = slot.slice(HOME_PREFIX.length)
        const chats = byProject.get(projectId)
        if (!chats || chats.length === 0) return null
        return createPortal(
          <section className="pb-4">
            <div className="agent-project-group-head px-3 py-2">
              <MessageSquare size={13} />
              <span className="agent-project-group-name">{CONFIG.UI_LABELS.SIDEBAR_CHATS}</span>
              <span className="agent-project-table-chip-count">{chats.length}</span>
            </div>
            {chats.map((s) => (
              <Button
                key={s.id}
                variant="bare"
                onClick={() => onOpen(s.id)}
                className="flex w-full items-center gap-3 border-t border-surface2 px-3 py-2.5 text-left text-sm text-on-surface hover:bg-surface2/60"
              >
                <MessageSquare size={14} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{s.title || CONFIG.UI_LABELS.UNTITLED_CHAT}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted">
                  {s.runId ? <Loader2 size={13} className="animate-spin" /> : timeAgo(s.updated)}
                </span>
              </Button>
            ))}
          </section>,
          el,
          slot
        )
      })}
    </>
  )
})
