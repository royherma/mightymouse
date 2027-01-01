import { JSX, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Brain, Check, ChevronDown, Columns3, Minus, Plus, ShieldCheck, SlidersHorizontal, Zap } from 'lucide-react'
import { useTabActive } from '../hooks/useInterval'
import { Button } from './Button'
import { SegmentedControl } from './SegmentedControl'
import { Switch } from './Switch'
import { ProviderIcon, type ProviderIconId } from './ProviderIcon'
import { CONFIG } from '../../../shared/config'
import type { AgentModelChoice, AgentModelOption, AgentSetupProgress, ModelInfo } from '../../../shared/types'
import { opencodeAccountName } from '../../../shared/model-label'
import {
  PLAN_BACKENDS,
  isPlanLoginOpen,
  planTierLabel,
  type AntigravityPlan,
  type PlanBackend,
  type PlanLogin,
  type PlanLoginPicks
} from '../../../shared/plan-logins'
import { EFFORT_LABELS, MODEL_SOURCES, PLAN_ARGS, isFullAccessProvider, isReasoningEffort, type FullAccessProvider, type ReasoningChoice, type ReasoningEffort } from '../../../shared/model-sources'
import { ThinkingDial, type DialLevel } from '../../../shared/model-picker/ThinkingDial'
import {
  MenuList,
  ModelMenu as SharedModelMenu,
  parseGroupHover,
  PickerIcon,
  PickerPop,
  SIDE_W,
  usePopover,
  WIDE_MENU_MAX_H,
  WIDE_MENU_W,
  type MenuGroup,
  type MenuItem,
  type MenuSetupRow,
  type ModelMenuProps
} from '../../../shared/model-picker/ModelMenu'
import { usePickerShortcut } from '../../../shared/model-picker/picker-shortcut'

export { WIDE_MENU_MAX_H, WIDE_MENU_W, type MenuGroup, type MenuItem, type MenuSetupRow }

export function ModelMenu(props: ModelMenuProps): JSX.Element {
  const tabActive = useTabActive()
  return (
    <PickerIcon.Provider value={ProviderIcon}>
      <SharedModelMenu {...props} active={props.active ?? tabActive} />
    </PickerIcon.Provider>
  )
}

// Chat has its own picker (mighty/ChatModelPicker.tsx) - a model-list change is a decision for both.

type Harness = AgentModelChoice['harness']

export const HARNESS_NAME: Record<Harness, string> = {
  claude: 'Claude',
  codex: 'Codex',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  grok: 'Grok',
  ollama: 'Local (Ollama)'
}

const isModelHarness = (h: string): h is Harness => h in HARNESS_NAME

const harnessIcon = (h: Harness): ProviderIconId => (h === 'ollama' || h === 'cursor' || h === 'antigravity' ? MODEL_SOURCES[h].icon : h)

const CODE_THINK_KEY = 'mm.code.think'
const CODE_EFFORT_KEY = 'mm.code.efforts'
const CODE_PLAN_KEY = 'mm.code.plan'
const CODE_MODELS_CACHE_KEY = 'mm.code.models.cache'
const CODE_FULL_ACCESS_CACHE_KEY = 'mm.code.fullAccess.cache'

type CachedModels = { options: AgentModelOption[]; selected: AgentModelChoice | null; needsSetup: Harness[] }

function readCachedModels(): CachedModels | null {
  try {
    const raw = localStorage.getItem(CODE_MODELS_CACHE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const obj = parsed as Partial<CachedModels>
    if (!Array.isArray(obj.options) || !Array.isArray(obj.needsSetup)) return null
    return { options: obj.options, selected: obj.selected ?? null, needsSetup: obj.needsSetup }
  } catch {
    return null
  }
}

function writeCachedModels(value: CachedModels): void {
  try {
    localStorage.setItem(CODE_MODELS_CACHE_KEY, JSON.stringify(value))
  } catch {
    return
  }
}

function readCachedFullAccess(): Partial<Record<FullAccessProvider, boolean>> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CODE_FULL_ACCESS_CACHE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Partial<Record<FullAccessProvider, boolean>>
  } catch {
    return {}
  }
}

function writeCachedFullAccess(value: Partial<Record<FullAccessProvider, boolean>>): void {
  try {
    localStorage.setItem(CODE_FULL_ACCESS_CACHE_KEY, JSON.stringify(value))
  } catch {
    return
  }
}

function readCodeThink(): boolean | undefined {
  try {
    const saved = localStorage.getItem(CODE_THINK_KEY)
    return saved === null ? undefined : saved !== '0'
  } catch {
    return undefined
  }
}

function readCodePlan(): boolean {
  try {
    return localStorage.getItem(CODE_PLAN_KEY) === '1'
  } catch {
    return false
  }
}

function readCodeEfforts(): Record<string, ReasoningChoice> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CODE_EFFORT_KEY) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, effort]) => effort === 'default' || isReasoningEffort(effort)))
  } catch {
    return {}
  }
}

export function ReasoningChip({ value, choices, onChange }: {
  value: ReasoningChoice
  choices: ReasoningEffort[]
  onChange: (choice: ReasoningChoice) => void
}): JSX.Element {
  const levels: ReasoningChoice[] = ['default', ...choices]
  return (
    <ModelMenu
      groups={[{ key: 'reasoning', name: 'Reasoning' }]}
      items={levels.map((level) => ({ id: level, group: 'reasoning', ...EFFORT_LABELS[level] }))}
      selectedId={value}
      onPick={(level) => { if (level === 'default' || isReasoningEffort(level)) onChange(level) }}
      ariaLabel="Reasoning level"
      searchable={false}
      title="Choose how much the agent thinks. Higher levels can take longer and use more tokens."
      triggerClassName="inline-flex w-fit items-center gap-1 rounded-lg border border-surface3 bg-surface2 px-2 py-1 text-xs font-medium text-on-surface hover:bg-surface1"
      trigger={<>
        <Brain size={12} strokeWidth={2.25} className="shrink-0 text-muted" />
        <span className="agent-chip-label">{EFFORT_LABELS[value].label}</span>
        <ChevronDown size={12} className="shrink-0 text-muted" strokeWidth={2.5} />
      </>}
    />
  )
}

export function useCodeModelPrefs(): {
  favorites: string[]
  efforts: Record<string, ReasoningChoice>
  setFavorite: (id: string, on: boolean) => void
  setEffort: (id: string, effort: ReasoningChoice) => void
} {
  const [favorites, setFavorites] = useState<string[]>([])
  const [efforts, setEfforts] = useState<Record<string, ReasoningChoice>>(readCodeEfforts)
  const dirtyFavs = useRef(new Map<string, boolean>())
  const dirtyEfforts = useRef<Record<string, ReasoningChoice>>({})
  useEffect(() => {
    void window.api?.codeModelPrefs?.().then((p) => {
      const mergedFavs = p.favorites.filter((id) => dirtyFavs.current.get(id) !== false)
      for (const [id, on] of dirtyFavs.current) {
        if (on && !mergedFavs.includes(id)) mergedFavs.push(id)
      }
      setFavorites(mergedFavs)
      const saved = Object.fromEntries(Object.entries(p.efforts).filter((e): e is [string, ReasoningChoice] => e[1] === 'default' || isReasoningEffort(e[1])))
      const local = readCodeEfforts()
      for (const [id, effort] of Object.entries(local)) {
        if (!(id in saved)) void window.api.codeSetModelPref({ id, effort })
      }
      setEfforts({ ...local, ...saved, ...dirtyEfforts.current })
    })
  }, [])
  const setFavorite = useCallback((id: string, on: boolean) => {
    dirtyFavs.current.set(id, on)
    setFavorites((cur) => (on ? [...cur.filter((x) => x !== id), id] : cur.filter((x) => x !== id)))
    void window.api.codeSetModelPref({ id, favorite: on })
  }, [])
  const setEffort = useCallback((id: string, effort: ReasoningChoice) => {
    dirtyEfforts.current[id] = effort
    setEfforts((cur) => ({ ...cur, [id]: effort }))
    void window.api.codeSetModelPref({ id, effort })
  }, [])
  return useMemo(() => ({ favorites, efforts, setFavorite, setEffort }), [favorites, efforts, setFavorite, setEffort])
}

let lastModels: CachedModels | null = readCachedModels()
let modelChoiceGen = 0

export function useAgentModels(): {
  loaded: boolean
  options: AgentModelOption[]
  selected: AgentModelChoice | null
  choose: (choice: AgentModelChoice) => void
  needsSetup: Harness[]
  setup: Partial<Record<Harness, AgentSetupProgress | 'failed'>>
  setUp: (harness: Harness) => void
  effort: ReasoningChoice
  efforts: ReasoningEffort[]
  setEffort: (choice: ReasoningChoice) => void
  canPlan: boolean
  plan: boolean
  setPlan: (on: boolean) => void
  canFullAccess: boolean
  fullAccess: boolean
  setFullAccess: (on: boolean) => void
  fullAccessByProvider: Partial<Record<FullAccessProvider, boolean>>
  setProviderFullAccess: (provider: FullAccessProvider, on: boolean) => void
  refreshFullAccess: () => void
  prefs: ReturnType<typeof useCodeModelPrefs>
} {
  const [planOn, setPlanOn] = useState(readCodePlan)
  const [fullAccessByProvider, setFullAccessByProvider] = useState<Partial<Record<FullAccessProvider, boolean>>>(readCachedFullAccess)
  const prefs = useCodeModelPrefs()
  const savedEfforts = prefs.efforts
  const [legacyThink] = useState(readCodeThink)
  const [loaded, setLoaded] = useState(lastModels !== null)
  const [options, setOptions] = useState<AgentModelOption[]>(lastModels?.options ?? [])
  const [selected, setSelected] = useState<AgentModelChoice | null>(lastModels?.selected ?? null)
  const [needsSetup, setNeedsSetup] = useState<Harness[]>(lastModels?.needsSetup ?? [])
  const [setup, setSetup] = useState<Partial<Record<Harness, AgentSetupProgress | 'failed'>>>({})
  const efforts = options.find((o) => o.harness === selected?.harness && o.model === selected.model)?.reasoningEfforts ?? []
  const key = selected ? `${selected.harness}:${selected.model}` : ''
  const saved = savedEfforts[key] ?? (legacyThink === undefined ? 'default' : legacyThink ? 'high' : 'low')
  const effort = saved !== 'default' && efforts.includes(saved) ? saved : 'default'
  const canPlan = selected !== null && PLAN_ARGS[selected.harness === 'ollama' ? 'claude' : selected.harness] !== undefined
  const plan = canPlan && planOn
  const rawProvider = selected ? (selected.harness === 'ollama' ? 'claude' : selected.harness) : ''
  const fullAccessProvider: FullAccessProvider | null = isFullAccessProvider(rawProvider) ? rawProvider : null
  const canFullAccess = fullAccessProvider !== null
  const fullAccess = fullAccessProvider !== null && fullAccessByProvider[fullAccessProvider] === true
  const fullAccessGen = useRef(0)
  const refreshFullAccess = (): void => {
    const gen = fullAccessGen.current
    void window.api?.settingsGet?.().then((s) => {
      if (gen !== fullAccessGen.current) return
      if (s?.codeFullAccess && typeof s.codeFullAccess === 'object') {
        writeCachedFullAccess(s.codeFullAccess)
        setFullAccessByProvider(s.codeFullAccess)
      }
    }, () => undefined)
  }
  const setProviderFullAccess = (provider: FullAccessProvider, on: boolean): void => {
    const gen = ++fullAccessGen.current
    setFullAccessByProvider((prev) => {
      const next = { ...prev, [provider]: on }
      writeCachedFullAccess(next)
      return next
    })
    void window.api.settingsSave?.({ codeFullAccess: { [provider]: on } }).then((s) => {
      if (gen !== fullAccessGen.current) return
      if (s?.codeFullAccess && typeof s.codeFullAccess === 'object') {
        writeCachedFullAccess(s.codeFullAccess)
        setFullAccessByProvider(s.codeFullAccess)
      }
    }, () => undefined)
  }
  const setFullAccess = (on: boolean): void => {
    if (fullAccessProvider) setProviderFullAccess(fullAccessProvider, on)
  }
  const setPlan = (on: boolean): void => {
    setPlanOn(on)
    try {
      localStorage.setItem(CODE_PLAN_KEY, on ? '1' : '0')
    } catch {
      return
    }
  }
  const setEffort = (choice: ReasoningChoice): void => {
    if (!selected || (choice !== 'default' && !efforts.includes(choice))) return
    prefs.setEffort(key, choice)
  }
  const load = useCallback((): Promise<void> => {
    if (!window.api?.codeAgentModels) return Promise.resolve()
    const gen = modelChoiceGen
    return window.api.codeAgentModels().then((r) => {
      const nextSelected = modelChoiceGen !== gen && lastModels?.selected ? lastModels.selected : r.selected
      lastModels = { options: r.options, selected: nextSelected, needsSetup: r.needsSetup }
      writeCachedModels(lastModels)
      setOptions(r.options)
      setSelected(nextSelected)
      setNeedsSetup(r.needsSetup)
      setLoaded(true)
    }, () => setLoaded(true))
  }, [])
  useEffect(() => {
    void load()
    refreshFullAccess()
    const onStorage = (e: StorageEvent): void => {
      if (e.key === CODE_MODELS_CACHE_KEY) {
        const next = readCachedModels()
        if (!next) return
        lastModels = next
        setOptions(next.options)
        setSelected(next.selected)
        setNeedsSetup(next.needsSetup)
        setLoaded(true)
      } else if (e.key === CODE_FULL_ACCESS_CACHE_KEY) {
        setFullAccessByProvider(readCachedFullAccess())
      }
    }
    window.addEventListener('storage', onStorage)
    const offModels = window.api?.onCodeAgentModelsChanged?.(() => void load())
    const offSetup = window.api?.onAgentSetupProgress?.((p) => setSetup((s) => ({ ...s, [p.harness]: p })))
    return () => {
      window.removeEventListener('storage', onStorage)
      offModels?.()
      offSetup?.()
    }
  }, [])
  const choose = (choice: AgentModelChoice): void => {
    modelChoiceGen++
    lastModels = lastModels
      ? { ...lastModels, selected: choice }
      : { options, selected: choice, needsSetup }
    writeCachedModels(lastModels)
    setSelected(choice)
    void window.api.codeSetAgentModel(choice)
  }
  const setUp = useCallback((harness: Harness): void => {
    setSetup((s) => ({ ...s, [harness]: { harness, message: CONFIG.CODE_PROVIDER_SETUP_COPY.starting, percent: null } }))
    void window.api.codeSetUpAgentProvider(harness).then(async (res) => {
      await load()
      setSetup((s) => {
        const next = { ...s }
        if (res.ok) delete next[harness]
        else next[harness] = 'failed'
        return next
      })
    })
  }, [load])
  return { loaded, options, selected, choose, needsSetup, setup, setUp, effort, efforts, setEffort, canPlan, plan, setPlan, canFullAccess, fullAccess, setFullAccess, fullAccessByProvider, setProviderFullAccess, refreshFullAccess, prefs }
}

export function triggerLabel(options: AgentModelOption[], value: AgentModelChoice): string {
  if (value.model === '') return `${HARNESS_NAME[value.harness]} (default)`
  return (
    options.find((o) => o.harness === value.harness && o.model === value.model)?.label ??
    value.model
  )
}


export function setupRowFor(
  harness: Harness,
  state: AgentSetupProgress | 'failed' | undefined,
  onSetUp: (harness: Harness) => void
): MenuSetupRow {
  const copy = CONFIG.CODE_PROVIDER_SETUP_COPY
  const sub =
    state === 'failed'
      ? copy.failed
      : state
        ? `${state.message}${state.percent !== null ? ` ${state.percent}%` : ''}…`
        : copy[harness]
  return {
    key: harness,
    name: HARNESS_NAME[harness],
    icon: harnessIcon(harness),
    sub,
    busy: state !== undefined && state !== 'failed',
    onClick: () => onSetUp(harness)
  }
}

type PlanAccounts = {
  logins: PlanLogin[]
  picks: PlanLoginPicks | null
  agy: AntigravityPlan[]
  adding: PlanBackend | null
  error: string
  choose: (backend: PlanBackend, id: string) => void
  add: (backend: PlanBackend) => void
}

function usePlanAccounts(): PlanAccounts {
  const [logins, setLogins] = useState<PlanLogin[]>([])
  const [picks, setPicks] = useState<PlanLoginPicks | null>(null)
  const [agy, setAgy] = useState<AntigravityPlan[]>([])
  const [adding, setAdding] = useState<PlanBackend | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void Promise.all([window.api.planLoginsList(), window.api.planLoginPicks(), window.api.planAntigravity()]).then(([l, p, a]) => {
      if (!live) return
      setLogins(l)
      setPicks(p)
      setAgy(a)
    })
    return () => { live = false }
  }, [])
  const choose = (backend: PlanBackend, id: string): void => {
    setPicks((p) => (p ? { ...p, [backend]: id } : p))
    void window.api.planLoginSetPick(backend, id).then(setPicks)
  }
  const add = (backend: PlanBackend): void => {
    setAdding(backend)
    setError('')
    const before = new Set(logins.map((l) => l.id))
    void window.api.planLoginsAdd(backend).then((r) => {
      setAdding(null)
      setLogins(r.logins)
      setError(r.error ?? '')
      const added = r.logins.find((l) => l.backend === backend && !before.has(l.id) && l.email !== '')
      if (added) choose(backend, added.id)
    })
  }
  return { logins, picks, agy, adding, error, choose, add }
}

const isPlanHarness = (h: Harness): h is PlanBackend => (PLAN_BACKENDS as readonly string[]).includes(h)

const pickedLogin = (backend: PlanBackend, accounts: PlanAccounts): PlanLogin | undefined => {
  const mine = accounts.logins.filter((l) => l.backend === backend && l.email !== '' && !l.paused)
  return mine.find((l) => l.id === accounts.picks?.[backend]) ?? mine[0]
}

const loginName = (l: PlanLogin): string => {
  const tier = planTierLabel(l.plan)
  return tier ? `${l.email} (${tier})` : l.email
}

function accountLabel(harness: Harness, accounts?: PlanAccounts): string | undefined {
  if (!accounts) return undefined
  if (harness === 'antigravity') return accounts.agy.find((p) => p.main && p.email !== '')?.email
  return undefined
}

function AccountSwitch({ backend, accounts }: { backend: PlanBackend; accounts: PlanAccounts }): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [now] = useState(() => Date.now())
  const L = CONFIG.UI_LABELS
  const mine = accounts.logins.filter((l) => l.backend === backend && l.email !== '' && !l.paused)
  const current = pickedLogin(backend, accounts)
  if (!current) return null
  return (
    <div className="mm-info-acct">
      <Button
        variant="bare"
        className="mm-pick-acct"
        aria-expanded={open}
        title={L.MODEL_PICK_ACCOUNT_TITLE}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{loginName(current)}</span>
        <ChevronDown size={10} strokeWidth={2.5} className="shrink-0 text-muted" />
      </Button>
      {open && (
        <div className="mm-pick-accts" role="listbox" aria-label={L.MODEL_PICK_ACCOUNT_TITLE}>
          {mine.map((l) => {
            const on = l.id === current.id
            const out = !isPlanLoginOpen(l, now)
            return (
              <Button
                variant="bare"
                key={l.id}
                role="option"
                aria-selected={on}
                className="mm-pick-row"
                onClick={() => {
                  accounts.choose(backend, l.id)
                  setOpen(false)
                }}
              >
                <span className="mm-pick-name">
                  <span className="mm-pick-label">{l.email}</span>
                  <small className={out ? 'is-out' : undefined}>{out ? L.MODEL_PICK_ACCOUNT_USED_UP : planTierLabel(l.plan) || HARNESS_NAME[backend]}</small>
                </span>
                {on && <span className="mm-pick-check"><Check size={10} strokeWidth={3.5} /></span>}
              </Button>
            )
          })}
          {accounts.adding === backend ? (
            <div className="mm-pick-accts-note">
              {L.MODEL_PICK_ACCOUNT_SIGNING_IN}{' '}
              <Button variant="bare" className="agent-settings-link" onClick={() => void window.api.planLoginsCancel()}>
                {L.MODEL_PICK_ACCOUNT_CANCEL}
              </Button>
            </div>
          ) : (
            <Button variant="bare" className="mm-pick-row" disabled={accounts.adding !== null} onClick={() => accounts.add(backend)}>
              <span className="mm-pick-logo"><Plus size={13} strokeWidth={2} /></span>
              <span className="mm-pick-name"><span className="mm-pick-label">{L.MODEL_PICK_ACCOUNT_ADD}</span></span>
            </Button>
          )}
          {accounts.error && <div className="mm-pick-accts-note">{accounts.error}</div>}
        </div>
      )}
    </div>
  )
}

const optionId = (o: AgentModelChoice): string => `${o.harness}:${o.model}`

function modelMenuParts(
  options: AgentModelOption[],
  onChange: (choice: AgentModelChoice) => void
): { groups: MenuGroup[]; items: MenuItem[]; pick: (id: string) => void } {
  const harnesses = [...new Set(options.map((o) => o.harness))]
  return {
    groups: harnesses.map((h) => ({
      key: h,
      name: HARNESS_NAME[h],
      icon: harnessIcon(h)
    })),
    items: options.map((o) => ({
      id: optionId(o),
      group: o.harness,
      label: o.label,
      icon: harnessIcon(o.harness),
      sub: o.model === '' ? CONFIG.UI_LABELS.MODEL_PICK_CLI_DEFAULT : undefined,
      thinks: (o.reasoningEfforts?.length ?? 0) > 0,
      section: o.harness === 'opencode' ? opencodeAccountName(o.model) : undefined
    })),
    pick: (id) => {
      const o = options.find((x) => optionId(x) === id)
      if (o) onChange({ harness: o.harness, model: o.model })
    }
  }
}

export function AgentModelPicker({
  options,
  value,
  onChange,
  needsSetup = [],
  setup = {},
  onSetUp
}: {
  options: AgentModelOption[]
  value: AgentModelChoice | null
  onChange: (choice: AgentModelChoice) => void
  needsSetup?: Harness[]
  setup?: Partial<Record<Harness, AgentSetupProgress | 'failed'>>
  onSetUp?: (harness: Harness) => void
}): JSX.Element | null {
  const prefs = useCodeModelPrefs()
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])
  const { groups, items } = useMemo(() => modelMenuParts(options, () => {}), [options])
  const pick = useCallback(
    (id: string) => {
      const o = options.find((x) => optionId(x) === id)
      if (o) onChangeRef.current({ harness: o.harness, model: o.model })
    },
    [options]
  )
  const setupRows = useMemo(
    () => (onSetUp ? needsSetup.map((h) => setupRowFor(h, setup[h], onSetUp)) : []),
    [onSetUp, needsSetup, setup]
  )
  if (options.length === 0 && (needsSetup.length === 0 || !onSetUp)) return null
  return (
    <ModelMenu
      favorites={prefs.favorites}
      onFavorite={prefs.setFavorite}
      shortcut
      groups={groups}
      items={items}
      selectedId={value ? optionId(value) : null}
      onPick={pick}
      setupRows={setupRows}
      title="Model the new agent runs on"
      triggerClassName="inline-flex w-fit max-w-[13rem] items-center gap-1.5 rounded-lg border border-surface3 bg-surface2 px-2 py-1 text-left text-xs font-medium text-on-surface hover:bg-surface1"
      trigger={
        <>
          {value && <ProviderIcon id={harnessIcon(value.harness)} size={13} />}
          <span className="agent-chip-label min-w-0 truncate">{value ? triggerLabel(options, value) : 'Set up a model'}</span>
          <ChevronDown size={12} className="shrink-0 text-muted" strokeWidth={2.5} />
        </>
      }
    />
  )
}

const effortLevels = (efforts: ReasoningEffort[]): DialLevel[] =>
  (['default', ...efforts] as ReasoningChoice[]).map((id) => ({
    id,
    ...EFFORT_LABELS[id],
    short: id === 'xhigh' ? 'X-high' : undefined
  }))

export function EffortBars({ filled, of }: { filled: number; of: number }): JSX.Element {
  return (
    <span className="mm-effort-bars" aria-hidden>
      {Array.from({ length: of }, (_, i) => <i key={i} data-on={i < filled || undefined} style={{ height: 4 + i * 2 }} />)}
    </span>
  )
}

const tokens = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : `${Math.round(n / 1e3)}K`

const dollars = (n: number): string => `${Number(n.toFixed(2))}`

function released(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const when = new Date(y, (m || 1) - 1, d || 1)
  const days = Math.floor((Date.now() - when.getTime()) / 86_400_000)
  const ago = days < 1 ? 'today'
    : days < 31 ? `${days} day${days === 1 ? '' : 's'} ago`
    : days < 365 ? `${Math.floor(days / 30.4)} month${Math.floor(days / 30.4) === 1 ? '' : 's'} ago`
    : `${Math.floor(days / 365)} year${Math.floor(days / 365) === 1 ? '' : 's'} ago`
  return `${when.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${ago}`
}

function InfoCard({ icon, title, sub, note, rows }: {
  icon: ProviderIconId
  title: string
  sub: string
  note?: string
  rows: Array<[string, ReactNode]>
}): JSX.Element {
  const shown = rows.filter((r) => !!r[1])
  return (
    <div className="mm-info">
      <div className="mm-info-head">
        <span className="mm-pick-logo"><ProviderIcon id={icon} size={18} /></span>
        <span className="min-w-0">
          <b>{title}</b>
          <small>{sub}</small>
        </span>
      </div>
      {note && <p>{note}</p>}
      {shown.length > 0 && (
        <dl>
          {shown.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function ModelInfoCard({ icon, label, sub, info, account }: { icon: ProviderIconId; label: string; sub: string; info?: ModelInfo; account?: ReactNode }): JSX.Element {
  const L = CONFIG.UI_LABELS
  const reads = info?.reads?.map((r) => (r === 'image' ? 'images' : r === 'pdf' ? 'PDFs' : r)).join(', ')
  return (
    <InfoCard
      icon={icon}
      title={info?.name ?? label}
      sub={sub}
      note={info ? info.description : L.MODEL_INFO_EMPTY}
      rows={[
        [L.MODEL_INFO_ACCOUNT, account],
        [L.MODEL_INFO_MAKER, info?.maker],
        [L.MODEL_INFO_RELEASED, info?.released && released(info.released)],
        [L.MODEL_INFO_CONTEXT, info?.context ? L.MODEL_INFO_CONTEXT_VALUE.replace('{n}', tokens(info.context)) : undefined],
        [L.MODEL_INFO_PRICE, info?.price && (info.price.input === 0 && info.price.output === 0
          ? L.MODEL_INFO_FREE
          : L.MODEL_INFO_PRICE_VALUE.replace('{in}', dollars(info.price.input)).replace('{out}', dollars(info.price.output)))],
        [L.MODEL_INFO_READS, reads && `Text, ${reads}`]
      ]}
    />
  )
}

export function ProviderInfoCard({ icon, title, sub, infos, account }: { icon: ProviderIconId; title: string; sub: string; infos: Array<ModelInfo | undefined>; account?: ReactNode }): JSX.Element {
  const L = CONFIG.UI_LABELS
  const known = infos.filter((i): i is ModelInfo => !!i)
  const newest = known.filter((i) => i.released).sort((a, b) => (b.released ?? '').localeCompare(a.released ?? ''))[0]
  return (
    <InfoCard
      icon={icon}
      title={title}
      sub={sub}
      rows={[
        [L.MODEL_INFO_ACCOUNT, account],
        [L.MODEL_INFO_MODELS, String(infos.length)],
        [L.MODEL_INFO_NEWEST, newest?.released && `${newest.name}, ${released(newest.released)}`],
        [L.MODEL_INFO_MAKER, [...new Set(known.flatMap((i) => (i.maker ? [i.maker] : [])))].slice(0, 4).join(', ') || undefined]
      ]}
    />
  )
}

function ModelDetails({ option, accounts }: { option: AgentModelOption; accounts: PlanAccounts }): JSX.Element {
  const L = CONFIG.UI_LABELS
  const account = option.harness === 'opencode' ? opencodeAccountName(option.model) : undefined
  const sub = isPlanHarness(option.harness)
    ? L.MODEL_INFO_PLAN.replace('{name}', HARNESS_NAME[option.harness])
    : account ? `${HARNESS_NAME[option.harness]} · ${account}` : HARNESS_NAME[option.harness]
  return <ModelInfoCard icon={harnessIcon(option.harness)} label={option.label} sub={sub} info={option.info} account={accountLabel(option.harness, accounts)} />
}

function ProviderDetails({ options, group, section, accounts }: { options: AgentModelOption[]; group: Harness; section?: string; accounts: PlanAccounts }): JSX.Element {
  const L = CONFIG.UI_LABELS
  const models = options.filter((o) => o.harness === group && o.model !== '' && (!section || opencodeAccountName(o.model) === section))
  return (
    <ProviderInfoCard
      icon={section === 'OpenRouter' ? 'openrouter' : harnessIcon(group)}
      title={section ?? HARNESS_NAME[group]}
      sub={section ? HARNESS_NAME[group] : isPlanHarness(group) ? L.MODEL_INFO_PLAN.replace('{name}', HARNESS_NAME[group]) : ''}
      infos={models.map((o) => o.info)}
      account={accountLabel(group, accounts)}
    />
  )
}

export function AgentSettingsChip({
  models,
  agents,
  align = 'left'
}: {
  models: ReturnType<typeof useAgentModels>
  agents?: { count: number; max: number; onChange: (n: number) => void; onOpenSideBySide?: (n: number) => void }
  align?: 'left' | 'right'
}): JSX.Element | null {
  const tabActive = useTabActive()
  const { options, selected, choose, needsSetup, setup, setUp, effort, efforts, setEffort, canPlan, plan, setPlan, canFullAccess, fullAccess, fullAccessByProvider, setProviderFullAccess, refreshFullAccess } = models
  const hasDial = selected !== null && efforts.length > 0
  const fitsSide = typeof window === 'undefined' || window.innerWidth >= WIDE_MENU_W + SIDE_W + 16
  const hasSide = fitsSide && (hasDial || canFullAccess || options.some((o) => o.info))
  const { open, setOpen, btnRef, menuRef, pos } = usePopover(WIDE_MENU_W + (hasSide ? SIDE_W : 0), WIDE_MENU_MAX_H, align, `${options.length}:${efforts.length}:${selected?.model}:${hasSide}`, tabActive)
  const [hover, setHover] = useState<string | null>(null)
  useEffect(() => {
    if (!open) setHover(null)
    else refreshFullAccess()
  }, [open])
  const accounts = usePlanAccounts()
  const chooseRef = useRef(choose)
  useEffect(() => {
    chooseRef.current = choose
  }, [choose])
  const { groups, items } = useMemo(() => modelMenuParts(options, () => {}), [options])
  const pick = useCallback(
    (id: string) => {
      const o = options.find((x) => optionId(x) === id)
      if (o) chooseRef.current({ harness: o.harness, model: o.model })
    },
    [options]
  )
  const close = useCallback(() => setOpen(() => false), [setOpen])
  usePickerShortcut({
    enabled: true,
    active: tabActive,
    open,
    setOpen,
    btnRef,
    items,
    selectedId: selected ? optionId(selected) : null,
    favorites: models.prefs.favorites,
    onPick: pick
  })
  const setupRows = useMemo(
    () => needsSetup.map((h) => setupRowFor(h, setup[h], setUp)),
    [needsSetup, setup, setUp]
  )
  const hasModels = items.length > 0 || setupRows.length > 0
  const L = CONFIG.UI_LABELS
  if (!models.loaded) {
    return <span className="skeleton inline-block h-[26px] w-28 rounded-lg" aria-label="Loading models" />
  }
  if (!selected && !hasModels) return null
  const label = selected ? triggerLabel(options, selected) : 'Set up a model'
  const agentCount = agents && agents.count > 1 ? L.CODE_DRAFT_AGENTS_COUNT.replace('{n}', String(agents.count)) : ''
  const hoverGroup = open && hover ? parseGroupHover(hover) : null
  const hoverOption = open && hover && !hoverGroup ? options.find((o) => optionId(o) === hover) : undefined
  const selectedOption = open && selected ? options.find((o) => optionId(o) === optionId(selected)) : undefined
  const dial = open && hasDial && selected && (
    <ThinkingDial
      levels={effortLevels(efforts)}
      value={effort}
      onChange={(id) => { if (id === 'default' || isReasoningEffort(id)) setEffort(id) }}
      label={L.CODE_DRAFT_THINKING}
    >
      <span className="mm-dial-for">
        <span className="mm-pick-logo"><ProviderIcon id={harnessIcon(selected.harness)} size={13} /></span>
        {label}
      </span>
      <p>{L.CODE_DRAFT_THINKING_NOTE}</p>
    </ThinkingDial>
  )
  const sideBody = !open || !hasSide ? null
    : hoverGroup && isModelHarness(hoverGroup.group) ? <ProviderDetails options={options} group={hoverGroup.group} section={hoverGroup.section} accounts={accounts} />
    : hoverOption ? <ModelDetails option={hoverOption} accounts={accounts} />
    : dial || (selectedOption && <ModelDetails option={selectedOption} accounts={accounts} />)
  const sideHarness = hoverGroup && isModelHarness(hoverGroup.group) ? hoverGroup.group : hoverOption?.harness ?? selected?.harness
  const sideRaw = sideHarness === 'ollama' ? 'claude' : sideHarness ?? ''
  const sideProvider: FullAccessProvider | null = isFullAccessProvider(sideRaw) ? sideRaw : null
  const sideBackend = sideRaw === 'claude' || sideRaw === 'codex' ? sideRaw : null
  const permissionsBox = open && sideProvider && (
    <div className="mm-info !flex-none !gap-2 !px-4 !py-3.5">
      {sideBackend && pickedLogin(sideBackend, accounts) && (
        <>
          <div className="text-xs font-semibold text-on-surface">
            {L.MODEL_PICK_ACCOUNT_BOX}
          </div>
          <AccountSwitch key={sideBackend} backend={sideBackend} accounts={accounts} />
        </>
      )}
      <div className="text-xs font-semibold text-on-surface">
        {L.CODE_FULL_ACCESS_TITLE} · {HARNESS_NAME[sideProvider]}
      </div>
      <SegmentedControl
        items={[
          { id: 'ask', label: L.CODE_FULL_ACCESS_ASK, icon: <ShieldCheck size={12} /> },
          { id: 'full', label: L.CODE_FULL_ACCESS_FULL, icon: <Zap size={12} /> }
        ]}
        active={fullAccessByProvider[sideProvider] === true ? 'full' : 'ask'}
        onChange={(id) => setProviderFullAccess(sideProvider, id === 'full')}
        textSize="text-xs"
        className="!mb-0"
      />
    </div>
  )
  const side = !open || !hasSide ? undefined : (
    <div className="flex flex-1 min-w-0 flex-col gap-2">
      {sideBody}
      {permissionsBox}
    </div>
  )

  return (
    <PickerIcon.Provider value={ProviderIcon}>
      <Button
        variant="bare"
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${L.CODE_DRAFT_SETTINGS_TITLE} (⌘/ to open, ⌘. to cycle favorites)`}
        className="agent-settings-chip inline-flex w-fit max-w-[18rem] items-center gap-1.5 rounded-lg border border-surface3 bg-surface2 px-2 py-1 text-left text-xs font-medium text-on-surface hover:bg-surface1"
        data-open={open ? '' : undefined}
      >
        {selected ? <ProviderIcon id={harnessIcon(selected.harness)} size={13} /> : <SlidersHorizontal size={12} strokeWidth={2.25} className="shrink-0 text-muted" />}
        <span className="agent-chip-label inline-flex min-w-0 items-center gap-1 truncate">
          <span className="truncate">{label}</span>
          {effort !== 'default' && (
            <>
              <span className="text-muted">·</span>
              <EffortBars filled={efforts.indexOf(effort) + 1} of={efforts.length} />
              <span>{EFFORT_LABELS[effort].label}</span>
            </>
          )}
          {plan && <span className="text-muted"> · {L.CODE_DRAFT_PLAN}</span>}
          {!plan && fullAccess && (
            <span
              className="inline-flex shrink-0 items-center text-accent"
              title={L.CODE_DRAFT_FULL_ACCESS}
              aria-label={L.CODE_DRAFT_FULL_ACCESS}
            >
              <Zap size={11} />
            </span>
          )}
          {agentCount && <span className="text-muted"> · {agentCount}</span>}
        </span>
        <ChevronDown size={12} className="agent-settings-caret shrink-0 text-muted" strokeWidth={2.5} />
      </Button>
      {open && (
        <PickerPop
          menuRef={menuRef}
          pos={pos}
          role="dialog"
          ariaLabel={L.CODE_DRAFT_SETTINGS_TITLE}
          side={side}
        >
          {hasModels && (
            <div role="listbox" aria-label="Model" className="flex min-h-0 flex-1 flex-col pt-1">
              <MenuList
                groups={groups}
                items={items}
                selectedId={selected ? optionId(selected) : null}
                onPick={pick}
                onClose={close}
                setupRows={setupRows}
                searchable={items.length > 8}
                onHover={hasSide ? setHover : undefined}
                favorites={models.prefs.favorites}
                onFavorite={models.prefs.setFavorite}
              />
            </div>
          )}
          <div className="mm-pick-foot">
            {!hasSide && hasDial && (
              <div className="mx-2 mb-2 flex flex-col gap-1.5 px-2 pt-1">
                <span className="text-xs font-medium text-on-surface">{L.CODE_DRAFT_THINKING}</span>
                <SegmentedControl
                  items={effortLevels(efforts).map((l) => ({ id: l.id, label: l.short ?? l.label }))}
                  active={effort}
                  onChange={(id) => { if (id === 'default' || isReasoningEffort(id)) setEffort(id) }}
                  textSize="text-xs"
                  className="!mb-0"
                />
              </div>
            )}
            {!hasSide && sideBackend && pickedLogin(sideBackend, accounts) && (
              <div className="mx-2 mb-2 flex flex-col gap-1 px-2">
                <span className="text-xs font-medium text-on-surface">{L.MODEL_PICK_ACCOUNT_BOX}</span>
                <AccountSwitch key={sideBackend} backend={sideBackend} accounts={accounts} />
              </div>
            )}
            {!hasSide && sideProvider && (
              <div className="mx-2 mb-2 flex flex-col gap-1.5 px-2">
                <span className="text-xs font-medium text-on-surface">
                  {L.CODE_FULL_ACCESS_TITLE} · {HARNESS_NAME[sideProvider]}
                </span>
                <SegmentedControl
                  items={[
                    { id: 'ask', label: L.CODE_FULL_ACCESS_ASK, icon: <ShieldCheck size={12} /> },
                    { id: 'full', label: L.CODE_FULL_ACCESS_FULL, icon: <Zap size={12} /> }
                  ]}
                  active={fullAccessByProvider[sideProvider] === true ? 'full' : 'ask'}
                  onChange={(id) => setProviderFullAccess(sideProvider, id === 'full')}
                  textSize="text-xs"
                  className="!mb-0"
                />
              </div>
            )}
            {canPlan && (
              <label className="mm-pick-agents">
                <span>{L.CODE_DRAFT_PLAN_FIRST}</span>
                <Switch on={plan} onChange={setPlan} label={L.CODE_DRAFT_PLAN_FIRST} />
              </label>
            )}
            {selected && selected.model !== '' && efforts.length === 0 && (
              <div className="mm-pick-note">
                <Brain size={14} strokeWidth={2} />
                {L.MODEL_PICK_NO_THINKING.replace('{name}', label)}
              </div>
            )}
            {agents && (
              <div className="mm-pick-agents">
                {agents.onOpenSideBySide ? (
                  <Button
                    variant="bare"
                    className="agent-settings-link"
                    onClick={() => {
                      setOpen(() => false)
                      agents.onOpenSideBySide?.(agents.count)
                    }}
                  >
                    <Columns3 size={13} strokeWidth={1.75} />
                    {L.CODE_DRAFT_AGENTS_OPEN}
                  </Button>
                ) : <span>{L.CODE_DRAFT_AGENTS}</span>}
                <span className="agent-draft-stepper">
                  <Button
                    variant="bare"
                    onClick={() => agents.onChange(Math.max(1, agents.count - 1))}
                    disabled={agents.count <= 1}
                    aria-label={L.CODE_DRAFT_AGENTS_FEWER}
                  >
                    <Minus size={11} strokeWidth={2} />
                  </Button>
                  <b>{agents.count}</b>
                  <Button
                    variant="bare"
                    onClick={() => agents.onChange(Math.min(agents.max, agents.count + 1))}
                    disabled={agents.count >= agents.max}
                    aria-label={L.CODE_DRAFT_AGENTS_MORE}
                  >
                    <Plus size={11} strokeWidth={2} />
                  </Button>
                </span>
              </div>
            )}
          </div>
        </PickerPop>
      )}
    </PickerIcon.Provider>
  )
}

const PERM_MENU_W = 264
const PERM_MENU_MAX_H = 220

export function AgentPermissionsButton({
  models
}: {
  models: ReturnType<typeof useAgentModels>
}): JSX.Element | null {
  const tabActive = useTabActive()
  const { selected, canFullAccess, fullAccess, setFullAccess, refreshFullAccess } = models
  const { open, setOpen, btnRef, menuRef, pos } = usePopover(PERM_MENU_W, PERM_MENU_MAX_H, 'left', selected?.harness ?? '', tabActive)
  useEffect(() => {
    if (open) refreshFullAccess()
  }, [open])
  if (!canFullAccess || !selected) return null
  const L = CONFIG.UI_LABELS
  const providerName = HARNESS_NAME[selected.harness === 'ollama' ? 'claude' : selected.harness]
  const activeLabel = fullAccess ? L.CODE_FULL_ACCESS_FULL : L.CODE_FULL_ACCESS_ASK
  const pick = (next: boolean): void => {
    setFullAccess(next)
    setOpen(() => false)
  }
  const rows = [
    { full: false, label: L.CODE_FULL_ACCESS_ASK, hint: L.CODE_FULL_ACCESS_ASK_HINT },
    { full: true, label: L.CODE_FULL_ACCESS_FULL, hint: L.CODE_FULL_ACCESS_FULL_HINT }
  ]
  return (
    <>
      <Button
        variant="bare"
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${L.CODE_FULL_ACCESS_TITLE}: ${activeLabel}`}
        title={`${L.CODE_FULL_ACCESS_TITLE} · ${providerName}: ${activeLabel}`}
        className={`inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg border transition-colors ${
          fullAccess
            ? 'border-accent/40 bg-accent/12 text-accent hover:bg-accent/18'
            : 'border-surface3 bg-surface2 text-muted hover:bg-surface1 hover:text-on-surface'
        }`}
      >
        {fullAccess ? <Zap size={13} /> : <ShieldCheck size={13} />}
      </Button>
      {open && (
        <PickerPop menuRef={menuRef} pos={pos} role="dialog" ariaLabel={L.CODE_FULL_ACCESS_TITLE}>
          <div className="p-2">
            <div className="px-2 pb-1.5 text-xs font-medium text-muted">
              {L.CODE_FULL_ACCESS_TITLE} · {providerName}
            </div>
            <div className="flex flex-col gap-0.5">
              {rows.map((r) => {
                const active = fullAccess === r.full
                return (
                  <Button
                    key={r.label}
                    variant="bare"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => pick(r.full)}
                    className="flex w-full items-start justify-between gap-2 rounded-lg px-2 py-2 text-left hover:bg-surface2"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-on-surface">{r.label}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-muted">{r.hint}</span>
                    </span>
                    {active && <Check size={14} className="mt-0.5 shrink-0 text-accent" />}
                  </Button>
                )
              })}
            </div>
          </div>
        </PickerPop>
      )}
    </>
  )
}
