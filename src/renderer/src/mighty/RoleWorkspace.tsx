import { JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronDown,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react'
import {
  formatRoleModelLabel,
  ROLE_MAX_MEMORY_LINES,
  ROLE_MAX_WARM,
  ROLE_MODEL_PRESETS,
  type RoleAtlasEntry,
  type RoleBackend,
  type RoleCapability,
  type RoleConfig,
  type RoleIcon,
  type RoleMode,
  type RoleModelPreset,
  type RoleRunRecord,
  type RoleSnapshot,
  type RoleUpsertPayload
} from '../../../shared/roles'
import type { MediaAttachment } from '../../../shared/types'
import { MODEL_SOURCES } from '../../../shared/model-sources'
import { ModelMenu, type MenuGroup, type MenuItem } from '../components/AgentModelPicker'
import { useModelCatalog } from '../components/ModelPicker'
import { ProviderIcon, providerIconFor, type ProviderIconId } from '../components/ProviderIcon'
import { Button } from '../components/Button'
import { RoleGlyph } from './RoleRailSection'
import { RoleIssueCard, type ResolvedRunProject } from './RoleIssueCard'

type DrawerTab = 'none' | 'config' | 'memory'

const ICON_OPTIONS: RoleIcon[] = [
  'bug',
  'rocket',
  'sparkles',
  'life-buoy',
  'terminal',
  'search',
  'wrench',
  'shield',
  'zap'
]

const BACKEND_OPTIONS: Array<{ id: RoleBackend; label: string }> = [
  { id: 'auto', label: 'Auto (follows MightyMouse)' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'grok', label: 'Grok' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'local', label: 'Local (Ollama)' },
  { id: 'mightymouse', label: 'MightyMouse Cloud' }
]

const EMPTY_DRAFT: RoleUpsertPayload = {
  name: '',
  icon: 'zap',
  description: '',
  playbook: '',
  examples: [],
  placeholder: '',
  ctaLabel: '',
  capability: 'edits-code',
  mode: 'fork',
  commsPolicy: 'standard',
  pinned: true,
  backend: 'claude',
  model: '',
  defaultProjectPath: '',
  skills: []
}

function roleBackendIcon(backend: RoleBackend, model?: string): ProviderIconId {
  if (backend === 'auto') return 'auto'
  if (backend === 'claude') return 'claude'
  if (backend === 'codex') return 'codex'
  if (backend === 'antigravity') return 'gemini'
  if (backend === 'grok') return 'grok'
  if (backend === 'opencode') return 'opencode'
  if (backend === 'openrouter') return 'openrouter'
  if (backend === 'local') return MODEL_SOURCES.ollama.icon
  if (backend === 'mightymouse') return model ? providerIconFor(model) : 'auto'
  return 'auto'
}

function capabilityBadge(role: RoleConfig): { label: string; tone: 'green' | 'blue' | 'muted' } {
  if (role.commsPolicy === 'draft-only' || role.capability === 'draft-only') {
    return { label: 'Draft-only · never sends', tone: 'blue' }
  }
  if (role.capability === 'read-verify') {
    return { label: 'Read & verify', tone: 'muted' }
  }
  return { label: 'Edits code', tone: 'green' }
}

function resolveRunProject(run: RoleRunRecord, atlas: RoleAtlasEntry[]): ResolvedRunProject {
  const byPath = atlas.find((e) => e.path === run.projectPath)
  if (byPath) {
    return {
      name: byPath.name,
      path: byPath.path,
      branch: byPath.branch,
      iconDataUrl: byPath.iconDataUrl ?? run.projectIconDataUrl,
      colorIdx: byPath.colorIdx ?? run.projectColorIdx
    }
  }
  if (run.projectIconDataUrl || run.projectColorIdx !== undefined) {
    return {
      name: run.projectName,
      path: run.projectPath,
      iconDataUrl: run.projectIconDataUrl,
      colorIdx: run.projectColorIdx
    }
  }
  const lower = run.prompt.toLowerCase()
  const byPrompt = [...atlas]
    .sort((a, b) => b.name.length - a.name.length)
    .find((e) => e.name.length >= 3 && lower.includes(e.name.toLowerCase()))
  if (byPrompt) {
    return {
      name: byPrompt.name,
      path: byPrompt.path,
      branch: byPrompt.branch,
      iconDataUrl: byPrompt.iconDataUrl,
      colorIdx: byPrompt.colorIdx
    }
  }
  return { name: run.projectName, path: run.projectPath }
}

export function RoleWorkspace({
  roleId,
  creating,
  onSelectRole,
  onDoneCreating,
  onOpenCode
}: {
  roleId: string | null
  creating: boolean
  onSelectRole: (id: string) => void
  onDoneCreating: () => void
  onOpenCode?: () => void
}): JSX.Element {
  const [snap, setSnap] = useState<RoleSnapshot | null>(null)
  const snapRef = useRef<RoleSnapshot | null>(null)
  const [prompt, setPrompt] = useState('')
  const [projectPath, setProjectPath] = useState('')
  const [filterProjectPath, setFilterProjectPath] = useState('')
  const [queueTab, setQueueTab] = useState<'active' | 'archived'>('active')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [attachments, setAttachments] = useState<MediaAttachment[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [dragOver, setDragOver] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [confirmDeleteRole, setConfirmDeleteRole] = useState(false)
  const [newLesson, setNewLesson] = useState('')
  const [undoToast, setUndoToast] = useState<{
    message: string
    onUndo: () => Promise<void>
  } | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({})
  const [spinningId, setSpinningId] = useState<string | null>(null)
  const [spinNote, setSpinNote] = useState<Record<string, string>>({})
  const [drawer, setDrawer] = useState<DrawerTab>(creating ? 'config' : 'none')
  const [draft, setDraft] = useState<RoleUpsertPayload>(EMPTY_DRAFT)
  const [skillsText, setSkillsText] = useState('')
  const [examplesText, setExamplesText] = useState('')
  const [memoryText, setMemoryText] = useState('')
  const [memorySaved, setMemorySaved] = useState(false)
  const [syncedRoleKey, setSyncedRoleKey] = useState('')
  const [rememberingId, setRememberingId] = useState<string | null>(null)
  const [rememberedIds, setRememberedIds] = useState<Record<string, boolean>>({})
  const [refreshingAtlas, setRefreshingAtlas] = useState(false)
  const [dispatchError, setDispatchError] = useState<string | null>(null)
  const [liveRuns, setLiveRuns] = useState<Record<string, RoleRunRecord>>({})
  const [liveModels, setLiveModels] = useState<RoleModelPreset[]>([])
  const catalog = useModelCatalog()
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let alive = true
    void Promise.all([
      window.api.codeAgentModels().catch(() => ({ options: [], selected: null, needsSetup: [] })),
      window.api.chatSourceModels().catch(() => []),
      window.api.settingsListLocalModels().catch(() => [])
    ]).then(([plans, sourced, local]) => {
      if (!alive) return
      const out: RoleModelPreset[] = []
      const seen = new Set<string>()
      const push = (p: RoleModelPreset): void => {
        if (seen.has(p.key)) return
        seen.add(p.key)
        out.push(p)
      }
      for (const o of plans.options) {
        if (o.harness !== 'claude' && o.harness !== 'codex' && o.harness !== 'antigravity' && o.harness !== 'grok') continue
        const group = MODEL_SOURCES[o.harness]?.name ?? o.harness
        push({
          key: `${o.harness}:${o.model}`,
          label: o.label,
          group,
          backend: o.harness,
          model: o.model
        })
      }
      const perSource = new Map<string, number>()
      for (const s of sourced) {
        if (s.source === 'cursor') continue
        const count = perSource.get(s.source) ?? 0
        if (count >= 6) continue
        perSource.set(s.source, count + 1)
        const backend: RoleBackend = s.source === 'ollama' ? 'local' : s.source
        const group = MODEL_SOURCES[s.source]?.name ?? s.source
        push({ key: `${backend}:${s.model}`, label: s.label, group, backend, model: s.model })
      }
      for (const l of local) {
        if (!l.tools) continue
        push({
          key: `local:${l.name}`,
          label: `Ollama · ${l.name}`,
          group: 'Local (Ollama)',
          backend: 'local',
          model: l.name
        })
      }
      setLiveModels(out)
    })
    return () => {
      alive = false
    }
  }, [])

  const modelOptions = useMemo(() => {
    const out: RoleModelPreset[] = []
    const seen = new Set<string>()
    const push = (p: RoleModelPreset): void => {
      if (seen.has(p.key)) return
      seen.add(p.key)
      out.push(p)
    }
    push(ROLE_MODEL_PRESETS[0])
    for (const m of liveModels) push(m)
    for (const c of catalog) {
      push({
        key: `mightymouse:${c.id}`,
        label: c.label,
        group: 'MightyMouse Cloud',
        backend: 'mightymouse',
        model: c.id
      })
    }
    for (const p of ROLE_MODEL_PRESETS) push(p)
    return out
  }, [liveModels, catalog])

  const { menuGroups, menuItems } = useMemo(() => {
    const groupMap = new Map<string, MenuGroup>()
    const items: MenuItem[] = []
    for (const m of modelOptions) {
      if (!groupMap.has(m.group)) {
        groupMap.set(m.group, {
          key: m.group,
          name: m.group,
          icon: roleBackendIcon(m.backend, m.model)
        })
      }
      items.push({
        id: m.key,
        group: m.group,
        label: m.label,
        icon: roleBackendIcon(m.backend, m.model)
      })
    }
    return { menuGroups: [...groupMap.values()], menuItems: items }
  }, [modelOptions])

  const hydrateLiveRunsFromSnapshot = useCallback((s: RoleSnapshot) => {
    snapRef.current = s
    setSnap(s)
    setLiveRuns((prev) => {
      let changed = false
      const next = { ...prev }
      for (const list of Object.values(s.runsByRole)) {
        for (const r of list) {
          if (r.status === 'running' && !next[r.id]) {
            next[r.id] = r
            changed = true
          } else if (r.status !== 'running' && next[r.id]) {
            delete next[r.id]
            changed = true
          }
        }
      }
      return changed ? next : prev
    })
  }, [])

  useEffect(() => {
    let alive = true
    void window.api.roles.getSnapshot().then((s) => {
      if (alive) hydrateLiveRunsFromSnapshot(s)
    })
    const offChanged = window.api.roles.onChanged((s) => {
      if (alive) hydrateLiveRunsFromSnapshot(s)
    })
    const offStream = window.api.roles.onStream((ev) => {
      if (!alive) return
      setLiveRuns((prev) => {
        if (ev.kind === 'done' && ev.run) {
          const next = { ...prev }
          delete next[ev.runId]
          return next
        }
        const cur =
          prev[ev.runId] ?? snapRef.current?.runsByRole[ev.roleId]?.find((r) => r.id === ev.runId)
        if (!cur) return prev
        const next: RoleRunRecord = { ...cur, lastActivityAt: ev.at ?? Date.now() }
        if (ev.kind === 'text' && ev.text !== undefined) next.output = ev.text
        if ((ev.kind === 'phase' || ev.kind === 'step') && ev.step) {
          if (next.steps.at(-1) !== ev.step) next.steps = [...next.steps, ev.step].slice(-40)
        }
        if (ev.stepEvent) {
          next.stepEvents = [...(next.stepEvents ?? []), ev.stepEvent].slice(-40)
        }
        return { ...prev, [ev.runId]: next }
      })
    })
    return () => {
      alive = false
      offChanged()
      offStream()
    }
  }, [hydrateLiveRunsFromSnapshot])

  useEffect(() => {
    if (!roleId && !creating && snap && snap.roles.length > 0) {
      onSelectRole(snap.roles[0].id)
    }
  }, [snap, roleId, creating, onSelectRole])

  const role: RoleConfig | undefined = useMemo(() => {
    if (!snap || creating) return undefined
    return snap.roles.find((r) => r.id === roleId) ?? snap.roles[0]
  }, [snap, roleId, creating])

  const roleSyncKey = creating ? '__creating__' : (role?.id ?? '')
  if (roleSyncKey && roleSyncKey !== syncedRoleKey) {
    setSyncedRoleKey(roleSyncKey)
    if (creating) {
      setDrawer('config')
      setDraft(EMPTY_DRAFT)
      setSkillsText('')
      setExamplesText('')
    } else if (role) {
      setProjectPath(role.defaultProjectPath ?? '')
      setFilterProjectPath('')
      setQueueTab('active')
      setConfirmDeleteRole(false)
      setSearchQuery('')
      setSearchOpen(false)
      setDraft({
        id: role.id,
        name: role.name,
        icon: role.icon,
        description: role.description,
        playbook: role.playbook,
        examples: role.examples ?? [],
        placeholder: role.placeholder ?? '',
        ctaLabel: role.ctaLabel ?? '',
        capability:
          role.capability ?? (role.commsPolicy === 'draft-only' ? 'draft-only' : 'edits-code'),
        mode: role.mode,
        commsPolicy: role.commsPolicy,
        pinned: role.pinned,
        backend: role.backend,
        model: role.model ?? '',
        defaultProjectPath: role.defaultProjectPath ?? '',
        skills: role.skills,
        projectOverrides: role.projectOverrides
      })
      setSkillsText(role.skills.join(', '))
      setExamplesText((role.examples ?? []).join('\n'))
    }
  }

  useEffect(() => {
    if (creating || !role) return
    void window.api.roles.readMemory(role.id).then(setMemoryText)
  }, [role, creating])

  const runs = useMemo(() => {
    if (!snap || !role) return []
    const saved = snap.runsByRole[role.id] ?? []
    const map = new Map<string, RoleRunRecord>()
    for (const r of saved) map.set(r.id, r)
    for (const r of Object.values(liveRuns)) {
      if (r.roleId === role.id) map.set(r.id, r)
    }
    return [...map.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }, [snap, role, liveRuns])

  const groupedIssues = useMemo(() => {
    const byId = new Map(runs.map((r) => [r.id, r]))
    const childrenByParent = new Map<string, RoleRunRecord[]>()
    const roots: RoleRunRecord[] = []

    for (const run of runs) {
      if (run.parentRunId && byId.has(run.parentRunId)) {
        const list = childrenByParent.get(run.parentRunId) ?? []
        list.push(run)
        childrenByParent.set(run.parentRunId, list)
      } else {
        roots.push(run)
      }
    }

    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    }

    return roots.map((root) => ({
      root,
      followUps: childrenByParent.get(root.id) ?? []
    }))
  }, [runs])

  const activeIssues = useMemo(
    () => groupedIssues.filter(({ root }) => !root.archivedAt),
    [groupedIssues]
  )

  const archivedIssues = useMemo(
    () => groupedIssues.filter(({ root }) => Boolean(root.archivedAt)),
    [groupedIssues]
  )

  const visibleIssues = useMemo(() => {
    if (!snap) return []
    const q = searchQuery.trim().toLowerCase()
    const base = queueTab === 'archived' ? archivedIssues : activeIssues
    return base.filter(({ root, followUps }) => {
      const proj = resolveRunProject(root, snap.atlas)
      if (filterProjectPath && proj.path !== filterProjectPath) return false
      if (!q) return true
      const matchRun = (r: RoleRunRecord): boolean =>
        r.prompt.toLowerCase().includes(q) || r.output.toLowerCase().includes(q)
      return proj.name.toLowerCase().includes(q) || matchRun(root) || followUps.some(matchRun)
    })
  }, [activeIssues, archivedIssues, queueTab, filterProjectPath, searchQuery, snap])

  const failedActiveCount = useMemo(
    () =>
      activeIssues.filter(({ root }) => root.status === 'error' || root.status === 'stopped')
        .length,
    [activeIssues]
  )

  const doneActiveCount = useMemo(
    () => activeIssues.filter(({ root }) => root.status === 'done').length,
    [activeIssues]
  )

  const showUndoToast = useCallback((message: string, onUndo: () => Promise<void>) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    setUndoToast({ message, onUndo })
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null)
      undoTimerRef.current = null
    }, 5500)
  }, [])

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    }
  }, [])

  const addAttachments = useCallback((items: MediaAttachment[]) => {
    if (items.length === 0) return
    setAttachments((prev) => {
      const seen = new Set(prev.map((a) => a.path))
      const added = items.filter((a) => !seen.has(a.path))
      for (const a of added) {
        if (a.kind === 'image') {
          void window.api.attachmentThumb(a.path).then((url) => {
            if (url) setThumbs((t) => ({ ...t, [a.path]: url }))
          })
        }
      }
      return [...prev, ...added].slice(0, 6)
    })
  }, [])

  const handlePickFiles = useCallback(async () => {
    const picked = await window.api.pickAttachments()
    addAttachments(picked)
  }, [addAttachments])

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const hasImage = [...e.clipboardData.items].some((it) => it.type.startsWith('image/'))
      if (!hasImage) return
      e.preventDefault()
      const saved = await window.api.pasteClipboardImage()
      if (saved) addAttachments([saved])
    },
    [addAttachments]
  )

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setDragOver(false)
      const files = [...e.dataTransfer.files]
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue
        const bytes = new Uint8Array(await file.arrayBuffer())
        const saved = await window.api.saveDroppedImage({
          bytes,
          type: file.type,
          name: file.name
        })
        if (saved) addAttachments([saved])
      }
    },
    [addAttachments]
  )

  const handleDispatch = useCallback(
    async (
      overridePrompt?: string,
      overrideProjectPath?: string,
      parentRunId?: string,
      overrideAttachmentPaths?: string[]
    ) => {
      if (!role || dispatching) return
      const text = (overridePrompt ?? prompt).trim()
      if (!text) return
      setDispatchError(null)
      setDispatching(true)
      const attached = overridePrompt ? undefined : attachments.length > 0 ? attachments : undefined
      if (!overridePrompt) {
        setPrompt('')
        setAttachments([])
      }
      try {
        const started = await window.api.roles.dispatch({
          roleId: role.id,
          prompt: text,
          projectPath: (overrideProjectPath ?? projectPath) || undefined,
          parentRunId,
          attachments: attached,
          attachmentPaths: overrideAttachmentPaths
        })
        setQueueTab('active')
        setLiveRuns((prev) => ({ ...prev, [started.id]: started }))
      } catch (err) {
        setDispatchError(err instanceof Error ? err.message : String(err))
        if (!overridePrompt) setPrompt(text)
      } finally {
        setDispatching(false)
      }
    },
    [role, dispatching, prompt, projectPath, attachments]
  )

  const handleReplySubmit = useCallback(
    async (run: RoleRunRecord) => {
      const text = (replyTexts[run.id] ?? '').trim()
      if (!text || !snap) return
      const proj = resolveRunProject(run, snap.atlas)
      setReplyTexts((prev) => ({ ...prev, [run.id]: '' }))
      await handleDispatch(text, proj.path, run.id)
    },
    [replyTexts, snap, handleDispatch]
  )

  const handleSpinOff = useCallback(
    async (runId: string) => {
      if (!role) return
      setSpinningId(runId)
      try {
        const res = await window.api.roles.spinOff(role.id, runId)
        if (res.ok) {
          onOpenCode?.()
          setSpinNote((prev) => ({ ...prev, [runId]: 'Opened' }))
        } else {
          setSpinNote((prev) => ({ ...prev, [runId]: res.reason }))
        }
        window.setTimeout(() => {
          setSpinNote((prev) => {
            const next = { ...prev }
            delete next[runId]
            return next
          })
        }, 3000)
      } finally {
        setSpinningId(null)
      }
    },
    [role, onOpenCode]
  )

  const handleDeleteRun = useCallback(
    async (runId: string) => {
      if (!role) return
      const roleIdForUndo = role.id
      const res = await window.api.roles.deleteRun(roleIdForUndo, runId)
      hydrateLiveRunsFromSnapshot(res.snapshot)
      const removed = res.removed ?? []
      if (removed.length > 0 && typeof window.api.roles.restoreRuns === 'function') {
        showUndoToast('Dismissed issue', async () => {
          const restored = await window.api.roles.restoreRuns(roleIdForUndo, removed)
          hydrateLiveRunsFromSnapshot(restored.snapshot)
        })
      }
    },
    [role, hydrateLiveRunsFromSnapshot, showUndoToast]
  )

  const handleArchiveRun = useCallback(
    async (runId: string, archived: boolean) => {
      if (!role || typeof window.api.roles.archiveRun !== 'function') return
      const roleIdForUndo = role.id
      const res = await window.api.roles.archiveRun(roleIdForUndo, runId, archived)
      hydrateLiveRunsFromSnapshot(res.snapshot)
      if (archived) {
        showUndoToast('Archived issue', async () => {
          const undone = await window.api.roles.archiveRun(roleIdForUndo, runId, false)
          hydrateLiveRunsFromSnapshot(undone.snapshot)
        })
      }
    },
    [role, hydrateLiveRunsFromSnapshot, showUndoToast]
  )

  const handleBulkClear = useCallback(
    async (kind: 'failed' | 'done') => {
      if (!role || typeof window.api.roles.bulkClear !== 'function') return
      const roleIdForUndo = role.id
      const res = await window.api.roles.bulkClear(roleIdForUndo, kind)
      hydrateLiveRunsFromSnapshot(res.snapshot)
      const removed = res.removed ?? []
      if (removed.length > 0 && typeof window.api.roles.restoreRuns === 'function') {
        const count = removed.filter((r) => !r.parentRunId).length || removed.length
        showUndoToast(
          kind === 'failed'
            ? `Cleared ${count} failed ${count === 1 ? 'issue' : 'issues'}`
            : `Archived ${count} done ${count === 1 ? 'issue' : 'issues'}`,
          async () => {
            const restored = await window.api.roles.restoreRuns(roleIdForUndo, removed)
            hydrateLiveRunsFromSnapshot(restored.snapshot)
          }
        )
      }
    },
    [role, hydrateLiveRunsFromSnapshot, showUndoToast]
  )

  const persistRolePatch = useCallback(
    async (patch: Partial<RoleUpsertPayload>) => {
      if (!role) return
      const res = await window.api.roles.upsert({
        id: role.id,
        name: role.name,
        icon: role.icon,
        description: role.description,
        playbook: role.playbook,
        examples: role.examples,
        mode: role.mode,
        commsPolicy: role.commsPolicy,
        pinned: role.pinned,
        backend: role.backend,
        model: role.model,
        defaultProjectPath: role.defaultProjectPath,
        skills: role.skills,
        projectOverrides: role.projectOverrides,
        ...patch
      })
      hydrateLiveRunsFromSnapshot(res.snapshot)
    },
    [role, hydrateLiveRunsFromSnapshot]
  )

  const handleQuickModelChange = useCallback(
    async (presetKey: string) => {
      if (!role) return
      const preset = modelOptions.find((p) => p.key === presetKey)
      if (!preset) return
      if (projectPath) {
        const current = role.projectOverrides?.[projectPath] ?? {}
        await persistRolePatch({
          projectOverrides: {
            ...(role.projectOverrides ?? {}),
            [projectPath]: { ...current, backend: preset.backend, model: preset.model }
          }
        })
        return
      }
      await persistRolePatch({ backend: preset.backend, model: preset.model })
    },
    [role, modelOptions, projectPath, persistRolePatch]
  )

  const handleSaveConfig = useCallback(async () => {
    if (!draft.name.trim()) return
    const skills = skillsText
      .split(',')
      .map((s) => s.trim().replace(/^\//, ''))
      .filter(Boolean)
    const examples = examplesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5)
    const res = await window.api.roles.upsert({ ...draft, skills, examples })
    hydrateLiveRunsFromSnapshot(res.snapshot)
    onDoneCreating()
    onSelectRole(res.role.id)
    setDrawer('none')
  }, [draft, skillsText, examplesText, hydrateLiveRunsFromSnapshot, onDoneCreating, onSelectRole])

  const handleDelete = useCallback(async () => {
    if (!role) return
    const res = await window.api.roles.delete(role.id)
    hydrateLiveRunsFromSnapshot(res.snapshot)
    setDrawer('none')
    if (res.snapshot.roles.length > 0) onSelectRole(res.snapshot.roles[0].id)
  }, [role, hydrateLiveRunsFromSnapshot, onSelectRole])

  const handleSaveMemory = useCallback(
    async (nextText?: string) => {
      if (!role) return
      const res = await window.api.roles.writeMemory(role.id, nextText ?? memoryText)
      setMemoryText(res.memory)
      hydrateLiveRunsFromSnapshot(res.snapshot)
      setMemorySaved(true)
      window.setTimeout(() => setMemorySaved(false), 1500)
    },
    [role, memoryText, hydrateLiveRunsFromSnapshot]
  )

  const handleAddLesson = useCallback(async () => {
    const clean = newLesson.trim()
    if (!clean) return
    const bullet = clean.startsWith('-') ? clean : `- ${clean}`
    const next = memoryText.trim() ? `${memoryText.trim()}\n${bullet}` : bullet
    setNewLesson('')
    await handleSaveMemory(next)
  }, [newLesson, memoryText, handleSaveMemory])

  const handleRemoveLesson = useCallback(
    async (index: number) => {
      const lines = memoryText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      lines.splice(index, 1)
      await handleSaveMemory(lines.join('\n'))
    },
    [memoryText, handleSaveMemory]
  )

  const handleRememberRun = useCallback(
    async (runId: string) => {
      if (!role) return
      setRememberingId(runId)
      try {
        const res = await window.api.roles.remember(role.id, runId)
        hydrateLiveRunsFromSnapshot(res.snapshot)
        if (res.added) {
          setRememberedIds((prev) => ({ ...prev, [runId]: true }))
          void window.api.roles.readMemory(role.id).then(setMemoryText)
        }
      } finally {
        setRememberingId(null)
      }
    },
    [role, hydrateLiveRunsFromSnapshot]
  )

  const handleRefreshAtlas = useCallback(async () => {
    setRefreshingAtlas(true)
    try {
      const next = await window.api.roles.refreshAtlas()
      hydrateLiveRunsFromSnapshot(next)
    } finally {
      setRefreshingAtlas(false)
    }
  }, [hydrateLiveRunsFromSnapshot])

  if (!snap) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted">
        Loading specialists…
      </div>
    )
  }

  const selectedAtlas = snap.atlas.find((e) => e.path === projectPath)
  const filteredAtlas = snap.atlas.find((e) => e.path === filterProjectPath)
  const selectedOverride = role && projectPath ? role.projectOverrides?.[projectPath] : undefined
  const memoryLines = memoryText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  const effectiveBackend =
    selectedOverride?.backend && selectedOverride.backend !== 'auto'
      ? selectedOverride.backend
      : (role?.backend ?? 'claude')
  const effectiveModel = selectedOverride?.model?.trim()
    ? selectedOverride.model.trim()
    : (role?.model ?? '')
  const activeModelSelectKey =
    modelOptions.find(
      (p) =>
        p.backend === effectiveBackend &&
        (p.model ?? '') === (effectiveModel || (effectiveBackend === 'claude' ? 'opus' : ''))
    )?.key ?? `${effectiveBackend}:${effectiveModel}`

  const toggleProjectFilter = (path: string): void => {
    setFilterProjectPath((cur) => (cur === path ? '' : path))
  }

  const primaryCtaLabel = role?.ctaLabel || (role?.id === 'bug-fixer' ? 'Fix it' : 'Run')
  const composerPlaceholder = selectedAtlas
    ? `Ask ${role?.name ?? 'specialist'} about ${selectedAtlas.name}…`
    : role?.placeholder ||
      `Ask ${role?.name ?? 'specialist'} across your ${snap.atlas.length} projects…`
  const badge = !creating && role ? capabilityBadge(role) : null

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
      <header className="flex min-h-[58px] shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-bg px-6 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-on-surface">
            {creating || !role ? <Plus size={16} /> : <RoleGlyph role={role} size={17} />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-[15px] font-[650] tracking-[-0.015em] text-on-surface">
                {creating ? 'New Specialist' : (role?.name ?? 'Specialists')}
              </h1>
              {badge && (
                <span
                  className="rounded-full px-2 py-0.5 text-[10.5px] font-[580] whitespace-nowrap"
                  style={
                    badge.tone === 'blue'
                      ? {
                          backgroundColor: 'color-mix(in srgb, var(--blue) 12%, transparent)',
                          color: 'var(--blue)'
                        }
                      : badge.tone === 'green'
                        ? {
                            backgroundColor: 'color-mix(in srgb, var(--green) 12%, transparent)',
                            color: 'var(--green)'
                          }
                        : {
                            backgroundColor: 'var(--surface2)',
                            color: 'var(--muted)'
                          }
                  }
                >
                  {badge.label}
                </span>
              )}
            </div>
            {!creating && role?.description && (
              <p className="mt-0.5 truncate text-[12px] text-muted">{role.description}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!creating && role && (
            <>
              {groupedIssues.length > 5 && (
                <div className="flex items-center">
                  {searchOpen ? (
                    <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-solid)] px-2 py-1">
                      <Search size={12} className="text-muted" />
                      <input
                        autoFocus
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter…"
                        className="w-28 bg-transparent text-[12px] text-on-surface placeholder:text-muted outline-none"
                      />
                      <Button
                        variant="bare"
                        onClick={() => {
                          setSearchQuery('')
                          setSearchOpen(false)
                        }}
                        className="text-muted hover:text-on-surface"
                      >
                        <X size={11} />
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="bare"
                      onClick={() => setSearchOpen(true)}
                      title="Search issues"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
                    >
                      <Search size={14} />
                    </Button>
                  )}
                </div>
              )}

              <Button
                variant="bare"
                onClick={() => setDrawer((d) => (d === 'memory' ? 'none' : 'memory'))}
                className={`inline-flex h-7 items-center rounded-lg px-2.5 text-[12.5px] font-[540] whitespace-nowrap transition-colors ${
                  drawer === 'memory'
                    ? 'bg-surface2 text-on-surface'
                    : 'text-on-surface hover:bg-surface2'
                }`}
              >
                Lessons ({memoryLines.length})
              </Button>
            </>
          )}

          <Button
            variant="bare"
            onClick={() => setDrawer((d) => (d === 'config' ? 'none' : 'config'))}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-[540] whitespace-nowrap transition-colors ${
              drawer === 'config'
                ? 'bg-surface2 text-on-surface'
                : 'text-on-surface hover:bg-surface2'
            }`}
          >
            <SlidersHorizontal size={13} />
            Settings
          </Button>
        </div>
      </header>

      {drawer === 'config' && (
        <div className="max-h-[65vh] shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] bg-surface1 px-6 py-4">
          <div className="mx-auto flex max-w-[720px] flex-col gap-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {snap.roles.map((r) => (
                  <Button
                    key={r.id}
                    variant={!creating && role?.id === r.id ? 'secondary' : 'ghost'}
                    size="sm"
                    onClick={() => {
                      onDoneCreating()
                      onSelectRole(r.id)
                    }}
                    className="whitespace-nowrap"
                  >
                    <RoleGlyph role={r} size={13} />
                    {r.name}
                    {!r.pinned && <span className="text-[10.5px] text-muted">(on-demand)</span>}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleRefreshAtlas()}
                  disabled={refreshingAtlas}
                  className="whitespace-nowrap"
                >
                  <RefreshCw size={12} className={refreshingAtlas ? 'animate-spin' : ''} />
                  Refresh projects ({snap.atlas.length})
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(EMPTY_DRAFT)
                    setSkillsText('')
                    setExamplesText('')
                  }}
                  className="whitespace-nowrap"
                >
                  <Plus size={13} />
                  New
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[12px] text-muted">
                Name
                <input
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. Bug Fixer"
                  className="rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[13px] text-on-surface outline-none focus:border-[var(--border-dark)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-muted">
                AI
                <select
                  value={draft.backend}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, backend: e.target.value as RoleBackend }))
                  }
                  className="rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[13px] text-on-surface outline-none focus:border-[var(--border-dark)]"
                >
                  {BACKEND_OPTIONS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-[12px] text-muted">
              What this specialist does (shown in header &amp; sidebar)
              <input
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                placeholder="e.g. Finds root cause across any project, fixes cleanly, and verifies."
                className="rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[13px] text-on-surface outline-none focus:border-[var(--border-dark)]"
              />
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                {ICON_OPTIONS.map((ic) => (
                  <Button
                    key={ic}
                    variant={draft.icon === ic ? 'secondary' : 'ghost'}
                    size="sm"
                    title={`Use ${ic} icon`}
                    onClick={() => setDraft((d) => ({ ...d, icon: ic }))}
                    className="w-8 px-0"
                  >
                    <RoleGlyph role={{ icon: ic }} size={14} />
                  </Button>
                ))}
              </div>
              <select
                value={draft.capability ?? 'edits-code'}
                onChange={(e) => {
                  const capability = e.target.value as RoleCapability
                  setDraft((d) => ({
                    ...d,
                    capability,
                    commsPolicy: capability === 'draft-only' ? 'draft-only' : 'standard'
                  }))
                }}
                className="rounded-lg border border-surface3 bg-bg px-2.5 py-1.5 text-[12px] text-on-surface"
              >
                <option value="edits-code">Edits code</option>
                <option value="read-verify">Read &amp; verify</option>
                <option value="draft-only">Draft-only (never sends)</option>
              </select>
              <select
                value={draft.mode}
                onChange={(e) => setDraft((d) => ({ ...d, mode: e.target.value as RoleMode }))}
                className="rounded-lg border border-surface3 bg-bg px-2.5 py-1.5 text-[12px] text-on-surface"
              >
                <option value="fork">Parallel issues (clean per task)</option>
                <option value="inbox">Daily inbox (rolling continuity)</option>
              </select>
              <label className="flex items-center gap-1.5 text-[12px] text-on-surface">
                <input
                  type="checkbox"
                  checked={draft.pinned}
                  onChange={(e) => setDraft((d) => ({ ...d, pinned: e.target.checked }))}
                />
                Pin in sidebar (top {ROLE_MAX_WARM} stay ready)
              </label>
            </div>

            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Playbook (instructions loaded on every issue)
              <textarea
                rows={3}
                value={draft.playbook}
                onChange={(e) => setDraft((d) => ({ ...d, playbook: e.target.value }))}
                placeholder="Step-by-step rules for how this specialist works…"
                className="rounded-lg border border-surface3 bg-bg px-3 py-2 text-[12.5px] text-on-surface outline-none focus:border-[var(--border-dark)]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[12px] text-muted">
                Attached skills (comma-separated)
                <input
                  value={skillsText}
                  onChange={(e) => setSkillsText(e.target.value)}
                  placeholder="diagnosing-bugs, commit-fix"
                  className="rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[12.5px] text-on-surface outline-none focus:border-[var(--border-dark)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-muted">
                Optional model override
                <input
                  value={draft.model ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))}
                  placeholder="Leave blank for backend default"
                  className="rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[12.5px] text-on-surface outline-none focus:border-[var(--border-dark)]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-2">
                {!creating && role && !confirmDeleteRole && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      if (groupedIssues.length > 0 || memoryLines.length > 0) {
                        setConfirmDeleteRole(true)
                      } else {
                        void handleDelete()
                      }
                    }}
                    className="whitespace-nowrap"
                  >
                    <Trash2 size={12} />
                    Delete
                  </Button>
                )}
                {!creating && role && confirmDeleteRole && (
                  <>
                    <span className="text-[12px] text-[var(--red)]">
                      Delete {role.name} and its {groupedIssues.length} issues?
                    </span>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void handleDelete()}
                      className="whitespace-nowrap"
                    >
                      Confirm delete
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteRole(false)}>
                      Keep
                    </Button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onDoneCreating()
                    setDrawer('none')
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSaveConfig()}
                  disabled={!draft.name.trim()}
                >
                  Save specialist
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {drawer === 'memory' && role && (
        <div className="max-h-[55vh] shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] bg-surface1 px-6 py-4">
          <div className="mx-auto flex max-w-[720px] flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-[13px] font-[600] text-on-surface">
                  Saved Lessons ({memoryLines.length} / {ROLE_MAX_MEMORY_LINES})
                </span>
                <p className="text-[11.5px] text-muted">
                  Loaded on every run so {role.name} does not repeat mistakes.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {memorySaved && <span className="text-[12px] text-[var(--green)]">Saved</span>}
                <Button variant="ghost" size="sm" onClick={() => setDrawer('none')}>
                  Done
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                value={newLesson}
                onChange={(e) => setNewLesson(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleAddLesson()
                  }
                }}
                placeholder="Add a lesson (e.g. Run tests before committing)…"
                className="min-w-0 flex-1 rounded-lg border border-surface3 bg-bg px-3 py-1.5 text-[12.5px] text-on-surface placeholder:text-muted outline-none focus:border-[var(--border-dark)]"
              />
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleAddLesson()}
                disabled={!newLesson.trim()}
                className="whitespace-nowrap"
              >
                <Plus size={12} />
                Add
              </Button>
            </div>

            {memoryLines.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[12px] text-muted">
                No lessons yet. Add one above or click Save lesson on any finished issue.
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {memoryLines.map((line, idx) => (
                  <div
                    key={`${idx}-${line.slice(0, 24)}`}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-bg px-3 py-2 text-[12.5px] text-on-surface"
                  >
                    <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">
                      {line.replace(/^-\s*/, '')}
                    </span>
                    <Button
                      variant="bare"
                      onClick={() => void handleRemoveLesson(idx)}
                      title="Remove lesson"
                      aria-label="Remove lesson"
                      className="shrink-0 rounded p-0.5 text-muted transition-colors hover:bg-surface2 hover:text-[var(--red)]"
                    >
                      <X size={12.5} />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!creating && role && (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-36 pt-4">
            <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3.5">
              {(groupedIssues.length > 0 || filteredAtlas) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <Button
                      variant="bare"
                      onClick={() => setQueueTab('active')}
                      className={`h-7 rounded-lg px-2.5 text-[12px] font-[560] transition-colors ${
                        queueTab === 'active'
                          ? 'bg-surface2 text-on-surface'
                          : 'text-muted hover:bg-surface1 hover:text-on-surface'
                      }`}
                    >
                      Active ({activeIssues.length})
                    </Button>
                    <Button
                      variant="bare"
                      onClick={() => setQueueTab('archived')}
                      className={`h-7 rounded-lg px-2.5 text-[12px] font-[560] transition-colors ${
                        queueTab === 'archived'
                          ? 'bg-surface2 text-on-surface'
                          : 'text-muted hover:bg-surface1 hover:text-on-surface'
                      }`}
                    >
                      Archived ({archivedIssues.length})
                    </Button>
                    {filteredAtlas && (
                      <Button
                        variant="bare"
                        onClick={() => setFilterProjectPath('')}
                        className="ml-1 inline-flex h-7 items-center gap-1 rounded-lg bg-surface2 px-2.5 text-[11.5px] font-[540] text-on-surface hover:bg-surface3"
                      >
                        <span>Project: {filteredAtlas.name}</span>
                        <X size={11} />
                      </Button>
                    )}
                  </div>

                  {queueTab === 'active' && (
                    <div className="flex items-center gap-1">
                      {failedActiveCount > 0 && (
                        <Button
                          variant="bare"
                          onClick={() => void handleBulkClear('failed')}
                          className="h-7 rounded-lg px-2 text-[11.5px] font-[540] text-muted transition-colors hover:bg-surface2 hover:text-[var(--red)]"
                        >
                          Clear failed ({failedActiveCount})
                        </Button>
                      )}
                      {doneActiveCount > 0 && (
                        <Button
                          variant="bare"
                          onClick={() => void handleBulkClear('done')}
                          className="h-7 rounded-lg px-2 text-[11.5px] font-[540] text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
                        >
                          Archive done ({doneActiveCount})
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {visibleIssues.length === 0 ? (
                <div className="mt-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-solid)]/60 px-6 py-12 text-center">
                  <div className="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-[var(--surface-solid)] text-on-surface shadow-bubble">
                    <RoleGlyph role={role} size={20} />
                  </div>
                  <div className="mb-1 text-[15px] font-[640] text-on-surface">
                    {queueTab === 'archived'
                      ? 'No archived issues'
                      : groupedIssues.length === 0
                        ? `${role.name} is ready`
                        : filteredAtlas
                          ? `No active issues in ${filteredAtlas.name}`
                          : 'All caught up'}
                  </div>
                  <p className="max-w-md text-[13px] text-muted">
                    {queueTab === 'archived'
                      ? 'Resolved issues you archive appear here.'
                      : role.description ||
                        `Ready on ${formatRoleModelLabel(effectiveBackend, effectiveModel)} across all ${snap.atlas.length} local projects.`}
                  </p>
                  {role.examples &&
                    role.examples.length > 0 &&
                    queueTab === 'active' &&
                    activeIssues.length === 0 && (
                      <div className="mt-5 grid w-full grid-cols-3 gap-2 text-left">
                        {role.examples.slice(0, 3).map((ex, i) => (
                          <Button
                            key={`${role.id}-ex-${i}`}
                            variant="bare"
                            onClick={() => {
                              setPrompt(ex)
                              inputRef.current?.focus()
                            }}
                            className="flex h-full flex-col items-start justify-start rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-solid)] p-3 text-left text-[12px] leading-snug font-normal text-on-surface transition-colors hover:border-[var(--border-dark)] hover:bg-surface1"
                          >
                            {ex}
                          </Button>
                        ))}
                      </div>
                    )}
                </div>
              ) : (
                visibleIssues.map(({ root, followUps }, idx) => (
                  <RoleIssueCard
                    key={root.id}
                    role={role}
                    run={root}
                    followUps={followUps}
                    project={resolveRunProject(root, snap.atlas)}
                    atlas={snap.atlas}
                    defaultExpanded={idx === 0 && root.status === 'done'}
                    replyText={replyTexts[root.id] ?? ''}
                    spinning={spinningId === root.id}
                    spinNote={spinNote[root.id]}
                    remembering={rememberingId === root.id}
                    remembered={Boolean(rememberedIds[root.id])}
                    onSelectProject={toggleProjectFilter}
                    onStop={(id) => void window.api.roles.stop(id)}
                    onRetry={(r, overridePath) => {
                      const proj = resolveRunProject(r, snap.atlas)
                      void handleDispatch(
                        r.prompt,
                        overridePath ?? proj.path,
                        undefined,
                        r.attachmentPaths
                      )
                    }}
                    onArchive={(id, archived) => void handleArchiveRun(id, archived)}
                    onReplyTextChange={(text) =>
                      setReplyTexts((prev) => ({ ...prev, [root.id]: text }))
                    }
                    onReplySubmit={(r) => void handleReplySubmit(r)}
                    onSpinOff={(id) => void handleSpinOff(id)}
                    onRemember={(id) => void handleRememberRun(id)}
                    onDelete={(id) => void handleDeleteRun(id)}
                  />
                ))
              )}
            </div>
          </div>

          {undoToast && (
            <div className="pointer-events-auto absolute bottom-[126px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-[var(--border-dark)] bg-on-surface px-3.5 py-2 text-[12.5px] text-bg shadow-bubble">
              <span>{undoToast.message}</span>
              <Button
                variant="bare"
                onClick={() => {
                  const fn = undoToast.onUndo
                  setUndoToast(null)
                  if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
                  void fn()
                }}
                className="rounded-md bg-bg/15 px-2 py-0.5 text-[12px] font-[600] text-bg hover:bg-bg/25"
              >
                Undo
              </Button>
            </div>
          )}

          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 px-6 pb-5 pt-8"
            style={{
              background: 'linear-gradient(to top, var(--bg) 68%, transparent)'
            }}
          >
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => void handleDrop(e)}
              className={`pointer-events-auto mx-auto flex w-full max-w-[720px] flex-col gap-2.5 rounded-2xl border bg-[var(--surface-solid)] px-4 py-3 shadow-bubble transition-colors focus-within:border-[var(--border-dark)] ${
                dragOver ? 'border-accent' : 'border-[var(--border-subtle)]'
              }`}
            >
              <textarea
                ref={inputRef}
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onPaste={(e) => void handlePaste(e)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || (!e.shiftKey && !e.ctrlKey))) {
                    e.preventDefault()
                    void handleDispatch()
                  }
                }}
                placeholder={composerPlaceholder}
                className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-on-surface placeholder:text-muted outline-none"
              />

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att) => (
                    <div
                      key={att.path}
                      className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-surface2 px-2 py-1 text-[11.5px] text-on-surface"
                    >
                      {thumbs[att.path] && (
                        <img
                          src={thumbs[att.path]}
                          alt=""
                          className="h-5 w-5 rounded object-cover"
                        />
                      )}
                      <span className="max-w-[140px] truncate">{att.name}</span>
                      <Button
                        variant="bare"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((a) => a.path !== att.path))
                        }
                        className="text-muted hover:text-on-surface"
                      >
                        <X size={12} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {dispatchError && (
                <div className="text-[12px] text-[var(--red)]">{dispatchError}</div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <div className="relative flex items-center rounded-lg border border-[var(--border-subtle)] bg-surface1 transition-colors hover:bg-surface2">
                    <select
                      value={projectPath}
                      onChange={(e) => setProjectPath(e.target.value)}
                      aria-label="Target project"
                      className="h-7 cursor-pointer appearance-none bg-transparent pl-2.5 pr-6 text-[12px] font-[520] text-on-surface outline-none"
                    >
                      <option value="">Auto · {snap.atlas.length} projects</option>
                      {snap.atlas.map((e) => (
                        <option key={e.path} value={e.path}>
                          {e.name}
                          {e.branch ? ` (${e.branch})` : ''}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={11}
                      className="pointer-events-none absolute right-2 text-muted"
                    />
                  </div>

                  <ModelMenu
                    groups={menuGroups}
                    items={menuItems}
                    selectedId={activeModelSelectKey}
                    onPick={(id) => void handleQuickModelChange(id)}
                    title="Model this specialist runs on"
                    triggerClassName="inline-flex h-7 max-w-[14rem] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-surface1 px-2.5 text-left text-[12px] font-[520] text-on-surface transition-colors hover:bg-surface2"
                    trigger={
                      <>
                        <ProviderIcon
                          id={roleBackendIcon(effectiveBackend, effectiveModel)}
                          size={13}
                        />
                        <span className="min-w-0 truncate">
                          {modelOptions.find((p) => p.key === activeModelSelectKey)?.label ??
                            formatRoleModelLabel(effectiveBackend, effectiveModel)}
                        </span>
                        <ChevronDown size={11} className="shrink-0 text-muted" strokeWidth={2.5} />
                      </>
                    }
                  />

                  <Button
                    variant="bare"
                    onClick={() => void handlePickFiles()}
                    title="Attach screenshot or file"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
                  >
                    <Paperclip size={13} />
                  </Button>
                </div>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleDispatch()}
                  disabled={!prompt.trim() || dispatching}
                  className="shrink-0 whitespace-nowrap rounded-xl px-3.5"
                >
                  {primaryCtaLabel}
                  <ArrowUp size={13} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
