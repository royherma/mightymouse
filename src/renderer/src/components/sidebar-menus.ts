import type { MouseEvent } from 'react'
import { CONFIG } from '../../../shared/config'
import { isOriginResolvable } from '../../../shared/relay-status'
import type { AgentRelaySessionInfo, NativeMenuItem } from '../../../shared/types'

const SEPARATOR = 'separator' as const

type MenuEntry<C> =
  | {
      label: string | ((ctx: C) => string)
      when?: (ctx: C) => boolean
      run: (ctx: C) => void | Promise<void>
    }
  | typeof SEPARATOR

export type SessionRefreshMode = 'name-and-emoji' | 'emoji'

export type SessionMenuContext = {
  session: AgentRelaySessionInfo
  cwd?: string
  ended: boolean
  archived: boolean
  pinned: boolean
  showModelIcons?: boolean
  toggleModelIcons?: () => void
  showPinnedProjectIcons?: boolean
  togglePinnedProjectIcons?: () => void
  open: () => void
  pin?: () => void
  rename?: () => void
  archive?: () => void
  onRefreshStart?: (mode: SessionRefreshMode) => void
  onRefreshEnd?: () => void
}

export type ProjectMenuContext = {
  cwd?: string
  collapsed: boolean
  toggleCollapsed: () => void
  openAll: () => void
  startAgent?: () => void
  newChat?: () => void
  edit?: () => void
  showSubprojectIcons?: boolean
  toggleSubprojectIcons?: () => void
}

export type PinnedMenuContext = {
  showPinnedProjectIcons: boolean
  togglePinnedProjectIcons: () => void
}

export type SpecialistsMenuContext = {
  collapsed: boolean
  toggleCollapsed: () => void
  manage: () => void
  hide?: () => void
}

export const sessionRef = (s: AgentRelaySessionInfo): string => s.sessionId ?? s.stated ?? (s.origin?.ptyId || s.origin?.tmuxPane || s.label)

const folderEntries = <C extends { cwd?: string }>(): MenuEntry<C>[] => [
  { label: 'Show in Finder', when: (c) => Boolean(c.cwd), run: (c) => window.api.openPath(c.cwd ?? '') },
  { label: 'Copy path', when: (c) => Boolean(c.cwd), run: (c) => navigator.clipboard.writeText(c.cwd ?? '') }
]

export const SESSION_MENU: MenuEntry<SessionMenuContext>[] = [
  { label: 'Open', run: (c) => c.open() },
  { label: (c) => (c.pinned ? 'Unpin' : 'Pin to top'), when: (c) => Boolean(c.pin) && !c.archived, run: (c) => c.pin?.() },
  { label: 'Rename…', when: (c) => Boolean(c.rename), run: (c) => c.rename?.() },
  {
    label: 'Refresh title, emoji & project',
    run: async (c) => {
      const ref = sessionRef(c.session)
      c.onRefreshStart?.('name-and-emoji')
      try {
        const renamed = await window.api.agentRelayRenameSession(ref)
        if (!renamed.ok) await window.api.agentRelayRefreshSessionEmojis(ref)
      } finally {
        c.onRefreshEnd?.()
      }
    }
  },
  {
    label: 'Hide conversation emojis',
    when: (c) => Boolean(c.session.emojis),
    run: async () => void (await window.api.settingsSetConversationEmojis(0))
  },
  {
    label: (c) => (c.showModelIcons ? 'Hide model icons' : 'Show model icons'),
    when: (c) => Boolean(c.toggleModelIcons),
    run: (c) => c.toggleModelIcons?.()
  },
  {
    label: (c) => (c.showPinnedProjectIcons ? 'Hide project icons in Pinned' : 'Show project icons in Pinned'),
    when: (c) => c.pinned && Boolean(c.togglePinnedProjectIcons),
    run: (c) => c.togglePinnedProjectIcons?.()
  },
  SEPARATOR,
  {
    label: 'Open terminal',
    when: (c) => !c.ended && isOriginResolvable(c.session.origin),
    run: async (c) => void (await window.api.agentRelayRevealSession(sessionRef(c.session)))
  },
  ...folderEntries<SessionMenuContext>(),
  SEPARATOR,
  { label: (c) => (c.archived ? 'Restore' : 'Archive'), when: (c) => Boolean(c.archive), run: (c) => c.archive?.() }
]

export const PROJECT_MENU: MenuEntry<ProjectMenuContext>[] = [
  { label: 'Start a new agent here', when: (c) => Boolean(c.cwd && c.startAgent), run: (c) => c.startAgent?.() },
  { label: CONFIG.UI_LABELS.ONE_APP_NEW_CHAT_HERE, when: (c) => Boolean(c.newChat), run: (c) => c.newChat?.() },
  { label: 'All agents', run: (c) => c.openAll() },
  { label: (c) => (c.collapsed ? 'Expand' : 'Collapse'), run: (c) => c.toggleCollapsed() },
  { label: 'Edit project', when: (c) => Boolean(c.edit), run: (c) => c.edit?.() },
  {
    label: (c) => (c.showSubprojectIcons ? 'Hide sub-project icons' : 'Show sub-project icons'),
    when: (c) => Boolean(c.cwd && c.toggleSubprojectIcons),
    run: (c) => c.toggleSubprojectIcons?.()
  },
  SEPARATOR,
  ...folderEntries<ProjectMenuContext>()
]

export const PINNED_MENU: MenuEntry<PinnedMenuContext>[] = [
  {
    label: (c) => (c.showPinnedProjectIcons ? 'Hide project icons in Pinned' : 'Show project icons in Pinned'),
    run: (c) => c.togglePinnedProjectIcons()
  }
]

export const SPECIALISTS_MENU: MenuEntry<SpecialistsMenuContext>[] = [
  { label: (c) => (c.collapsed ? 'Expand' : 'Collapse'), run: (c) => c.toggleCollapsed() },
  { label: 'New or manage specialists', run: (c) => c.manage() },
  SEPARATOR,
  { label: 'Hide Specialists', when: (c) => Boolean(c.hide), run: (c) => c.hide?.() }
]

function visible<C>(entries: MenuEntry<C>[], ctx: C): MenuEntry<C>[] {
  const out: MenuEntry<C>[] = []
  for (const e of entries) {
    if (e === SEPARATOR) {
      if (out.length > 0 && out[out.length - 1] !== SEPARATOR) out.push(e)
    } else if (e.when?.(ctx) ?? true) out.push(e)
  }
  if (out[out.length - 1] === SEPARATOR) out.pop()
  return out
}

export async function showMenu<C>(event: MouseEvent, entries: MenuEntry<C>[], ctx: C): Promise<void> {
  event.preventDefault()
  event.stopPropagation()
  const shown = visible(entries, ctx)
  const items: NativeMenuItem[] = shown.map((e, i) =>
    e === SEPARATOR
      ? { type: SEPARATOR }
      : { id: String(i), label: typeof e.label === 'function' ? e.label(ctx) : e.label }
  )
  const picked = await window.api.nativeMenu(items)
  const entry = picked === null ? undefined : shown[Number(picked)]
  if (entry && entry !== SEPARATOR) await entry.run(ctx)
}
