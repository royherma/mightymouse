import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { sessionRow } from '../../shared/relay-status'
import {
  detectTactilePhase,
  deterministicTactileOptions,
  extractExplicitChoices,
  type TactileSuggestResult,
  type TactileSuggestion,
  type TactileSurface
} from '../../shared/tactile-suggest'
import type { AgentRelaySessionInfo } from '../../shared/types'
import { isTypingTarget } from './mighty/mighty-shared'

const SOUND_KEY = 'mm.tactile.sound.v1'
const EMOJI_KEY = 'mm.tactile.emojis.v1'
const NUMBERS_KEY = 'mm.tactile.numbers.v1'
const LAYOUT_KEY = 'mm.tactile.layout.v1'
const TACTILE_KEY = 'mm.tactile.mode.v1'
const PAGE_SIZE = 3
const CHARGE_10X_MS = 1000
const CHARGE_100X_MS = 2000
const CHARGE_1000X_MS = 3000

export type ChargeLevel = 0 | 1 | 2 | 3

export type TactileLayout = 'auto' | 'row' | 'stack'

export interface TactilePrefs {
  enabled: boolean
  sound: boolean
  emojis: boolean
  numbers: boolean
  layout: TactileLayout
}

export type TactileOption = TactileSuggestion

export interface TactileChargeState {
  idx: number
  pct: number
  level: ChargeLevel
  label: string
}

export interface TactileCommandState {
  effectiveLockedKey: string | null
  visibleOptions: TactileOption[]
  allOptions: TactileOption[]
  safePage: number
  totalPages: number
  deckOpen: boolean
  soundOn: boolean
  emojisOn: boolean
  layout: TactileLayout
  pulse: { id: number; x: number; y: number } | null
  sentFlash: { key: string; text: string } | null
  charging: TactileChargeState | null
  refreshing: boolean
  lockPane: (key: string) => void
  unlockPane: () => void
  toggleDeck: () => void
  closeDeck: () => void
  playHoverTick: () => void
  cyclePage: (delta?: 1 | -1) => void
  startCharge: (idx: number, opt: TactileOption, clickXY?: { x: number; y: number }) => void
  releaseCharge: () => void
  cancelCharge: () => void
  toggleSound: () => void
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

function readLayout(): TactileLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    return raw === 'row' || raw === 'stack' || raw === 'auto' ? raw : 'auto'
  } catch {
    return 'auto'
  }
}

const tactileListeners = new Set<() => void>()
const notifyTactile = (): void => tactileListeners.forEach((fn) => fn())
let tactilePrefs: TactilePrefs = {
  enabled: readBool(TACTILE_KEY, false),
  sound: readBool(SOUND_KEY, true),
  emojis: readBool(EMOJI_KEY, true),
  numbers: readBool(NUMBERS_KEY, false),
  layout: readLayout()
}

export function subscribeTactileMode(fn: () => void): () => void {
  tactileListeners.add(fn)
  return () => tactileListeners.delete(fn)
}

export const getTactilePrefs = (): TactilePrefs => tactilePrefs
export const getTactileMode = (): boolean => tactilePrefs.enabled

function updateTactilePrefs(patch: Partial<TactilePrefs>): void {
  tactilePrefs = { ...tactilePrefs, ...patch }
  try {
    if (patch.enabled !== undefined) localStorage.setItem(TACTILE_KEY, patch.enabled ? '1' : '0')
    if (patch.sound !== undefined) localStorage.setItem(SOUND_KEY, patch.sound ? '1' : '0')
    if (patch.emojis !== undefined) localStorage.setItem(EMOJI_KEY, patch.emojis ? '1' : '0')
    if (patch.numbers !== undefined) localStorage.setItem(NUMBERS_KEY, patch.numbers ? '1' : '0')
    if (patch.layout !== undefined) localStorage.setItem(LAYOUT_KEY, patch.layout)
  } catch {
    /* ignore */
  }
  notifyTactile()
}

export interface TactileRuntime {
  deckOpen: boolean
  refreshing: boolean
  arriveSeq: number
  altHeld: boolean
}

const runtimeListeners = new Set<() => void>()
const notifyRuntime = (): void => runtimeListeners.forEach((fn) => fn())
let tactileRuntime: TactileRuntime = { deckOpen: false, refreshing: false, arriveSeq: 0, altHeld: false }

export function subscribeTactileRuntime(fn: () => void): () => void {
  runtimeListeners.add(fn)
  return () => runtimeListeners.delete(fn)
}

export const getTactileRuntime = (): TactileRuntime => tactileRuntime

function updateTactileRuntime(patch: Partial<TactileRuntime>): void {
  const nextDeck = patch.deckOpen ?? tactileRuntime.deckOpen
  const nextRef = patch.refreshing ?? tactileRuntime.refreshing
  const nextSeq = patch.arriveSeq ?? tactileRuntime.arriveSeq
  const nextAlt = patch.altHeld ?? tactileRuntime.altHeld
  if (
    nextDeck === tactileRuntime.deckOpen &&
    nextRef === tactileRuntime.refreshing &&
    nextSeq === tactileRuntime.arriveSeq &&
    nextAlt === tactileRuntime.altHeld
  ) {
    return
  }
  tactileRuntime = { deckOpen: nextDeck, refreshing: nextRef, arriveSeq: nextSeq, altHeld: nextAlt }
  notifyRuntime()
}

export function toggleTactileDeck(): void {
  const next = !tactileRuntime.deckOpen
  updateTactileRuntime({ deckOpen: next })
  playTick(next ? 'lock' : 'cycle', tactilePrefs.sound)
}

export function closeTactileDeck(): void {
  if (!tactileRuntime.deckOpen) return
  updateTactileRuntime({ deckOpen: false })
}

export function setTactileMode(on: boolean): void {
  const next = Boolean(on)
  if (!next) updateTactileRuntime({ deckOpen: false, refreshing: false })
  if (next === tactilePrefs.enabled) return
  updateTactilePrefs({ enabled: next })
}

export function toggleTactileMode(): void {
  setTactileMode(!tactilePrefs.enabled)
}

export function toggleTactileSound(): void {
  const next = !tactilePrefs.sound
  updateTactilePrefs({ sound: next })
  if (next) playTick('cycle', true)
}

export function toggleTactileEmojis(): void {
  updateTactilePrefs({ emojis: !tactilePrefs.emojis })
}

export function toggleTactileNumbers(): void {
  updateTactilePrefs({ numbers: !tactilePrefs.numbers })
}

const LAYOUT_CYCLE: readonly TactileLayout[] = ['auto', 'stack', 'row']

export function cycleTactileLayout(): void {
  const idx = LAYOUT_CYCLE.indexOf(tactilePrefs.layout)
  updateTactilePrefs({ layout: LAYOUT_CYCLE[(idx + 1) % LAYOUT_CYCLE.length] })
}

let audioCtx: AudioContext | null = null
let noiseBuf: AudioBuffer | null = null

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf
  const len = Math.floor(ctx.sampleRate * 0.04)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.004))
  }
  noiseBuf = buf
  return buf
}

function playMechanicalClick(
  ctx: AudioContext,
  when: number,
  freq: number,
  bodyFreq: number,
  vol: number,
  decay: number
): void {
  const src = ctx.createBufferSource()
  src.buffer = getNoiseBuffer(ctx)
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(freq, when)
  bp.Q.setValueAtTime(3.2, when)
  const ng = ctx.createGain()
  ng.gain.setValueAtTime(vol, when)
  ng.gain.exponentialRampToValueAtTime(0.0001, when + decay)
  src.connect(bp)
  bp.connect(ng)
  ng.connect(ctx.destination)
  src.start(when)
  src.stop(when + decay + 0.004)

  const osc = ctx.createOscillator()
  const og = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(bodyFreq, when)
  osc.frequency.exponentialRampToValueAtTime(Math.max(80, bodyFreq * 0.42), when + decay)
  og.gain.setValueAtTime(vol * 0.45, when)
  og.gain.exponentialRampToValueAtTime(0.0001, when + decay)
  osc.connect(og)
  og.connect(ctx.destination)
  osc.start(when)
  osc.stop(when + decay + 0.004)
}

function playTick(kind: 'hover' | 'lock' | 'cycle' | 'fire' | 'charge' | 'tier' | 'arrive', enabled: boolean, level = 0): void {
  if (!enabled || typeof window === 'undefined') return
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    if (!audioCtx) audioCtx = new Ctor()
    const ctx = audioCtx
    const run = (): void => {
      const now = ctx.currentTime
      if (kind === 'hover') {
        playMechanicalClick(ctx, now, 3400, 1450, 0.14, 0.012)
      } else if (kind === 'arrive') {
        playMechanicalClick(ctx, now, 2600, 920, 0.06, 0.01)
        playMechanicalClick(ctx, now + 0.055, 3100, 1140, 0.065, 0.01)
        playMechanicalClick(ctx, now + 0.11, 3700, 1380, 0.075, 0.012)
      } else if (kind === 'lock') {
        playMechanicalClick(ctx, now, 2200, 620, 0.2, 0.018)
      } else if (kind === 'cycle') {
        playMechanicalClick(ctx, now, 2800, 980, 0.16, 0.014)
        playMechanicalClick(ctx, now + 0.028, 3600, 1320, 0.14, 0.012)
      } else if (kind === 'charge') {
        const f = 2200 + Math.min(14, level) * 180
        const b = 700 + Math.min(14, level) * 95
        playMechanicalClick(ctx, now, f, b, 0.15, 0.012)
      } else if (kind === 'tier') {
        const base = level >= 3 ? 4200 : level === 2 ? 3400 : 2700
        const body = level >= 3 ? 1750 : level === 2 ? 1320 : 960
        playMechanicalClick(ctx, now, base, body, 0.24, 0.018)
        playMechanicalClick(ctx, now + 0.032, base + 600, body + 280, 0.2, 0.016)
      } else {
        playMechanicalClick(ctx, now, 1800, 380, 0.28, 0.024)
        playMechanicalClick(ctx, now + 0.014, 4200, 1600, 0.22, 0.016)
      }
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().then(run).catch(() => {})
    } else {
      run()
    }
  } catch {
    return
  }
}

function isTerminalOrInput(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true
  const el = target instanceof HTMLElement ? target : null
  if (el?.closest('.xterm, .agent-screen, .session-detail-terminal')) return true
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  return Boolean(active?.closest('.xterm, .agent-screen, .session-detail-terminal, input, textarea, [contenteditable="true"]'))
}

function applyChargeIntensity(opt: TactileOption, level: ChargeLevel): { text: string; tag: string } {
  const baseText = opt.sendText ?? ''
  if (level === 0) return { text: baseText, tag: '' }
  const tag = level === 3 ? '1000x' : level === 2 ? '100x' : '10x'
  if (opt.escalations) {
    return { text: opt.escalations[level - 1], tag }
  }
  if (level === 3) {
    return {
      text: `${baseText} Make it 1000x better - rethink from first principles, leave zero rough edges, fix everything you uncover, verify live end-to-end, and ship at absolute peak craft.`,
      tag
    }
  }
  if (level === 2) {
    return {
      text: `${baseText} Make it 100x better - push way past the obvious, think from first principles, and build something genuinely remarkable and finessed.`,
      tag
    }
  }
  return {
    text: `${baseText} Make it 10x better - be thorough, elevate the craft, and verify end-to-end.`,
    tag
  }
}

export function isOptionChargeable(opt: TactileOption): boolean {
  if (opt.action) return false
  if (opt.escalations) return true
  return opt.chargeable !== false
}

function emojisForLabel(label: string, hint?: string): string {
  if (hint && hint.trim()) return hint.trim()
  const l = label.toLowerCase()
  if (/\b(ship|deploy|publish|launch)\b/.test(l)) return '🚀'
  if (/\b(commit|push|merge)\b/.test(l)) return '📦'
  if (/\b(fix|bug|repair|patch)\b/.test(l)) return '🔧'
  if (/\b(verify|test|check|gate|confirm)\b/.test(l)) return '🧪'
  if (/\b(diff|review|inspect|show)\b/.test(l)) return '🔍'
  if (/\b(explain|why|what|clarify)\b/.test(l)) return '💡'
  if (/\b(simple|simplest|clean|minimal)\b/.test(l)) return '🧹'
  if (/\b(pause|hold|stop|wait|back|cancel|revert|undo)\b/.test(l)) return '⏸️'
  if (/\b(full screen|zoom|open)\b/.test(l)) return '🖥️'
  if (/\b(status|summary|summarize|left)\b/.test(l)) return '📋'
  if (/\b(yes|approve|go ahead|continue|proceed)\b/.test(l)) return '✅'
  return '⚡'
}

function baseOptionsFor(session: AgentRelaySessionInfo, surface: TactileSurface): TactileOption[] {
  const health = sessionRow(session, 0).health
  const workingMs = health === 'working' && session.busySince ? Math.max(0, Date.now() - session.busySince) : undefined
  const preview = session.preview?.trim()
  const extractedChoices = extractExplicitChoices(preview)
  const phase = detectTactilePhase({
    health,
    workingMs,
    lastAgent: preview,
    paneTail: preview,
    extractedChoices,
    hasHistory: Boolean(session.tldr || session.aiTitle || session.lastTurnEndedAt || session.handedBackAt)
  })
  const res = deterministicTactileOptions({
    phase,
    surface,
    subject: session.tldr || session.aiTitle,
    workingMs,
    paneTail: preview,
    extractedChoices
  })
  return [...res.primary, ...res.secondary]
}

const suggestCache = new Map<string, TactileOption[]>()

export function useTactileCommand(params: {
  enabled: boolean
  setEnabled: (on: boolean) => void
  surface?: TactileSurface
  shown: AgentRelaySessionInfo[]
  cols: number
  paneKey: (s: AgentRelaySessionInfo) => string
  needsYou: (s: AgentRelaySessionInfo) => boolean
  onZoom: (s: AgentRelaySessionInfo) => void
}): TactileCommandState {
  const { enabled, setEnabled, surface = 'grid', shown, cols, paneKey, needsYou, onZoom } = params
  const prefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  const runtime = useSyncExternalStore(subscribeTactileRuntime, getTactileRuntime, getTactileRuntime)
  const soundOn = prefs.sound
  const emojisOn = prefs.emojis
  const layout = prefs.layout
  const deckOpen = runtime.deckOpen
  const refreshing = runtime.refreshing
  const [lockedKey, setLockedKey] = useState<string | null>(null)
  const [unfocused, setUnfocused] = useState(false)
  const [page, setPage] = useState(0)
  const [pulse, setPulse] = useState<{ id: number; x: number; y: number } | null>(null)
  const [sentFlash, setSentFlash] = useState<{ key: string; text: string } | null>(null)
  const [smartMap, setSmartMap] = useState<Record<string, TactileOption[]>>({})
  const smartMapRef = useRef(smartMap)
  useEffect(() => {
    smartMapRef.current = smartMap
  }, [smartMap])
  const [refreshNonce, setRefreshNonce] = useState(0)
  const fpByKey = useRef<Record<string, string>>({})
  const attemptedAiFp = useRef<Set<string>>(new Set())
  const lastAiAtByKey = useRef<Record<string, number>>({})
  const [charging, setCharging] = useState<TactileChargeState | null>(null)
  const chargeRef = useRef<{
    idx: number
    opt: TactileOption
    startedAt: number
    level: ChargeLevel
    raf: number
    xy?: { x: number; y: number }
  } | null>(null)
  const pulseSeq = useRef(0)

  const effectiveLockedKey = useMemo(() => {
    if (!enabled || shown.length === 0) return null
    if (unfocused && shown.length > 1) return null
    if (lockedKey && shown.some((s) => paneKey(s) === lockedKey)) return lockedKey
    const urgent = shown.find(needsYou)
    return paneKey(urgent ?? shown[0])
  }, [enabled, shown, lockedKey, unfocused, paneKey, needsYou])

  const lockedSession = useMemo(
    () => (effectiveLockedKey ? shown.find((s) => paneKey(s) === effectiveLockedKey) ?? null : null),
    [effectiveLockedKey, shown, paneKey]
  )

  const sessionSignal = lockedSession
    ? [
        lockedSession.sessionId || lockedSession.label,
        surface,
        lockedSession.lastTurnEndedAt ?? 0,
        lockedSession.busySince ? 1 : 0,
        lockedSession.waiting ?? 0,
        lockedSession.handedBackAt ?? 0,
        lockedSession.tldr ?? '',
        lockedSession.aiTitle ?? '',
        refreshNonce
      ].join('|')
    : ''

  useEffect(() => {
    if (!enabled || !lockedSession) return
    const key = paneKey(lockedSession)
    const ref = lockedSession.sessionId || lockedSession.label
    if (typeof window.api?.agentRelayTactileSuggest !== 'function') return
    let cancelled = false

    const toOptions = (res: TactileSuggestResult): TactileOption[] => {
      const seen = new Set<string>()
      const merged: TactileOption[] = []
      for (const item of [...res.primary, ...res.secondary]) {
        const lk = item.label.toLowerCase()
        if (seen.has(lk)) continue
        seen.add(lk)
        merged.push({ ...item, emoji: emojisForLabel(item.label, item.emoji) })
      }
      return merged
    }

    const fetchAiFor = (fp: string): void => {
      const cached = suggestCache.get(fp)
      if (cached) {
        setSmartMap((m) => (m[key] === cached ? m : { ...m, [key]: cached }))
        updateTactileRuntime({ refreshing: false })
        return
      }
      if (attemptedAiFp.current.has(fp)) {
        updateTactileRuntime({ refreshing: false })
        return
      }
      const now = Date.now()
      const hasOptionsAlready = (smartMapRef.current[key]?.length ?? 0) > 0
      if (hasOptionsAlready && now - (lastAiAtByKey.current[key] ?? 0) < 10_000) {
        updateTactileRuntime({ refreshing: false })
        return
      }
      attemptedAiFp.current.add(fp)
      lastAiAtByKey.current[key] = now
      updateTactileRuntime({ refreshing: true })
      void window.api
        .agentRelayTactileSuggest(ref, surface)
        .then((res) => {
          const mapped = toOptions(res)
          if (mapped.length > 0) {
            const resFp = res.fingerprint ?? fp
            fpByKey.current[key] = resFp
            if (res.source === 'ai') suggestCache.set(resFp, mapped)
            setSmartMap((m) => ({ ...m, [key]: mapped }))
            if (!cancelled) {
              playTick('arrive', tactilePrefs.sound)
              updateTactileRuntime({ refreshing: false, arriveSeq: tactileRuntime.arriveSeq + 1 })
              return
            }
          }
          if (!cancelled) updateTactileRuntime({ refreshing: false })
        })
        .catch(() => {
          attemptedAiFp.current.delete(fp)
          if (!cancelled) updateTactileRuntime({ refreshing: false })
        })
    }

    const syncNow = (forceAi: boolean): void => {
      void window.api
        .agentRelayTactileSuggest(ref, surface, { instant: true })
        .then((res) => {
          if (cancelled) return
          const fp = res.fingerprint ?? sessionSignal
          const changed = fpByKey.current[key] !== fp
          if (!changed && !forceAi) return
          fpByKey.current[key] = fp
          const cachedAi = suggestCache.get(fp)
          if (cachedAi) {
            setSmartMap((m) => (m[key] === cachedAi ? m : { ...m, [key]: cachedAi }))
            updateTactileRuntime({ refreshing: false })
            return
          }
          const mapped = toOptions(res)
          if (mapped.length > 0) {
            setSmartMap((m) => ({ ...m, [key]: mapped }))
          } else {
            setSmartMap((m) => (m[key]?.length ? { ...m, [key]: [] } : m))
          }
          if (
            res.phase === 'working_early' ||
            res.phase === 'working_long' ||
            res.phase === 'fresh_empty' ||
            res.phase === 'permission_prompt'
          ) {
            updateTactileRuntime({ refreshing: false })
            return
          }
          fetchAiFor(fp)
        })
        .catch(() => {})
    }

    syncNow(true)
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') syncNow(false)
    }, 5000)

    return () => {
      cancelled = true
      window.clearInterval(poll)
      updateTactileRuntime({ refreshing: false })
    }
  }, [enabled, lockedSession, paneKey, sessionSignal, surface])

  const options = useMemo(() => {
    if (!lockedSession) return []
    const key = paneKey(lockedSession)
    if (key in smartMap) return smartMap[key]
    return baseOptionsFor(lockedSession, surface)
  }, [lockedSession, paneKey, smartMap, surface])

  const prevLockedRef = useRef<string | null>(null)
  useEffect(() => {
    if (prevLockedRef.current !== null && prevLockedRef.current !== effectiveLockedKey) {
      queueMicrotask(() => closeTactileDeck())
    }
    prevLockedRef.current = effectiveLockedKey
  }, [effectiveLockedKey])

  const allOptions = useMemo(() => options.slice(0, 6), [options])
  const totalPages = Math.max(1, Math.ceil(options.length / PAGE_SIZE))
  const safePage = page % totalPages
  const visibleOptions = options.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  const toggleSound = toggleTactileSound

  const toggleDeck = (): void => {
    cancelCharge()
    toggleTactileDeck()
  }

  const closeDeck = (): void => {
    cancelCharge()
    closeTactileDeck()
  }

  const lockPane = (key: string): void => {
    if (!unfocused && key === effectiveLockedKey) return
    setUnfocused(false)
    setLockedKey(key)
    setPage(0)
    playTick('lock', soundOn)
  }

  const unlockPane = (): void => {
    cancelCharge()
    setUnfocused(true)
  }

  const playHoverTick = (): void => {
    playTick('hover', soundOn)
  }

  const cyclePage = (delta: 1 | -1 = 1): void => {
    if (totalPages > 1) {
      setPage((p) => (p + delta + totalPages) % totalPages)
      playTick('cycle', soundOn)
      return
    }
    if (!lockedSession || typeof window.api?.agentRelayTactileSuggest !== 'function') return
    const key = paneKey(lockedSession)
    const ref = lockedSession.sessionId || lockedSession.label
    playTick('cycle', soundOn)
    updateTactileRuntime({ refreshing: true })
    void window.api
      .agentRelayTactileSuggest(ref, surface, { fresh: true })
      .then((res) => {
        const merged = [...res.primary, ...res.secondary].map((item) => ({
          ...item,
          emoji: emojisForLabel(item.label, item.emoji)
        }))
        if (merged.length > 0) {
          if (res.fingerprint) {
            fpByKey.current[key] = res.fingerprint
            if (res.source === 'ai') suggestCache.set(res.fingerprint, merged)
          }
          setSmartMap((m) => ({ ...m, [key]: merged }))
          playTick('arrive', tactilePrefs.sound)
          updateTactileRuntime({ refreshing: false, arriveSeq: tactileRuntime.arriveSeq + 1 })
          return
        }
        updateTactileRuntime({ refreshing: false })
      })
      .catch(() => updateTactileRuntime({ refreshing: false }))
  }

  const triggerPulse = (x: number, y: number): void => {
    pulseSeq.current += 1
    const id = pulseSeq.current
    setPulse({ id, x, y })
    window.setTimeout(() => setPulse((cur) => (cur?.id === id ? null : cur)), 320)
  }

  const fireOption = (opt: TactileOption, clickXY?: { x: number; y: number }, level: ChargeLevel = 0): void => {
    if (!lockedSession) return
    const key = paneKey(lockedSession)
    playTick('fire', soundOn, level)
    if (clickXY) triggerPulse(clickXY.x, clickXY.y)

    if (opt.action === 'zoom') {
      closeTactileDeck()
      setEnabled(false)
      onZoom(lockedSession)
      return
    }
    if (opt.action === 'cancel') {
      closeTactileDeck()
      if (typeof window.api?.agentRelaySessionKeys === 'function') {
        void window.api.agentRelaySessionKeys(lockedSession.sessionId || lockedSession.label, [{ key: 'Escape' }])
        setSentFlash({ key, text: opt.label })
        window.setTimeout(() => setSentFlash((cur) => (cur?.key === key ? null : cur)), 1200)
      }
      return
    }
    if (opt.sendText && typeof window.api?.agentRelaySessionReply === 'function') {
      const { text, tag } = applyChargeIntensity(opt, level)
      void window.api.agentRelaySessionReply(lockedSession.label, text)
      closeTactileDeck()
      delete fpByKey.current[key]
      setPage(0)
      setSentFlash({ key, text: tag ? `${opt.label} [${tag}]` : opt.label })
      window.setTimeout(() => setSentFlash((cur) => (cur?.key === key ? null : cur)), 1200)
      window.setTimeout(() => setRefreshNonce((n) => n + 1), 1400)
      const nextUrgent = shown.find((s) => paneKey(s) !== key && needsYou(s))
      if (nextUrgent) {
        setLockedKey(paneKey(nextUrgent))
        setPage(0)
      }
    }
  }

  const cancelCharge = (): void => {
    if (!chargeRef.current) return
    cancelAnimationFrame(chargeRef.current.raf)
    chargeRef.current = null
    setCharging(null)
  }

  const startCharge = (idx: number, opt: TactileOption, clickXY?: { x: number; y: number }): void => {
    if (!isOptionChargeable(opt)) {
      fireOption(opt, clickXY, 0)
      return
    }
    if (chargeRef.current) return
    const startedAt = performance.now()
    const state = { idx, opt, startedAt, level: 0 as ChargeLevel, raf: 0, xy: clickXY }
    let lastNotch = -1
    chargeRef.current = state
    const tick = (): void => {
      if (chargeRef.current !== state) return
      const elapsed = performance.now() - state.startedAt
      const pct = Math.min(100, Math.round((elapsed / CHARGE_1000X_MS) * 100))
      const nextLevel: ChargeLevel =
        elapsed >= CHARGE_1000X_MS ? 3 : elapsed >= CHARGE_100X_MS ? 2 : elapsed >= CHARGE_10X_MS ? 1 : 0
      if (nextLevel > state.level) {
        state.level = nextLevel
        playTick('tier', soundOn, nextLevel)
      } else {
        const notch = Math.floor(elapsed / 160)
        if (notch > lastNotch && notch > 0 && elapsed < CHARGE_1000X_MS) {
          lastNotch = notch
          playTick('charge', soundOn, notch)
        }
      }
      setCharging({ idx, pct, level: nextLevel, label: opt.label })
      if (pct < 100) state.raf = requestAnimationFrame(tick)
    }
    state.raf = requestAnimationFrame(tick)
  }

  const releaseCharge = (): void => {
    const cur = chargeRef.current
    if (!cur) return
    cancelAnimationFrame(cur.raf)
    chargeRef.current = null
    setCharging(null)
    fireOption(cur.opt, cur.xy, cur.level)
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (enabled && e.key === 'Alt' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        updateTactileRuntime({ altHeld: true })
      }
      if (
        e.metaKey &&
        e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        (e.key.toLowerCase() === 'm' || e.code === 'KeyM')
      ) {
        e.preventDefault()
        if (!enabled) {
          setEnabled(true)
          updateTactileRuntime({ deckOpen: true })
          playTick('lock', soundOn)
        } else {
          toggleDeck()
        }
        return
      }
      if (!enabled) return
      if (e.key === 'Escape') {
        if (deckOpen) {
          e.preventDefault()
          closeDeck()
          return
        }
        if (surface === 'grid') {
          e.preventDefault()
          cancelCharge()
          setEnabled(false)
        }
        return
      }
      if (deckOpen && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          const idx = Number(e.key) - 1
          const opt = visibleOptions[idx]
          if (!opt) return
          e.preventDefault()
          if (!e.repeat) startCharge(idx, opt)
          return
        }
        if (e.key === '4' || e.key === 'Tab' || e.key === ']' || e.key === '[') {
          e.preventDefault()
          cyclePage(e.shiftKey || e.key === '[' ? -1 : 1)
          return
        }
      }
      const optDigit =
        e.altKey && !e.metaKey && !e.ctrlKey
          ? e.code === 'Digit1'
            ? 1
            : e.code === 'Digit2'
              ? 2
              : e.code === 'Digit3'
                ? 3
                : e.code === 'Digit4'
                  ? 4
                  : 0
          : 0
      if (optDigit >= 1 && optDigit <= 3) {
        const opt = visibleOptions[optDigit - 1]
        if (!opt) return
        e.preventDefault()
        if (!e.repeat) startCharge(optDigit - 1, opt)
        return
      }
      if (optDigit === 4) {
        e.preventDefault()
        cyclePage(e.shiftKey ? -1 : 1)
        return
      }
      if (isTerminalOrInput(e.target)) return
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1
        const opt = visibleOptions[idx]
        if (!opt) return
        e.preventDefault()
        if (!e.repeat) startCharge(idx, opt)
        return
      }
      if (e.key === '4' || e.key === 'Tab' || e.key === ']' || e.key === '[') {
        e.preventDefault()
        cyclePage(e.shiftKey || e.key === '[' ? -1 : 1)
        return
      }
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && shown.length > 1) {
        e.preventDefault()
        const idx = shown.findIndex((s) => paneKey(s) === effectiveLockedKey)
        const cur = idx >= 0 ? idx : 0
        const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : -cols
        const nextIdx = (cur + delta + shown.length) % shown.length
        lockPane(paneKey(shown[nextIdx]))
      }
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Alt') {
        updateTactileRuntime({ altHeld: false })
        if (chargeRef.current) releaseCharge()
      }
      if (!enabled) return
      if (
        (e.key >= '1' && e.key <= '6') ||
        e.code === 'Digit1' ||
        e.code === 'Digit2' ||
        e.code === 'Digit3' ||
        e.code === 'Digit4' ||
        e.code === 'Digit5' ||
        e.code === 'Digit6'
      ) {
        releaseCharge()
      }
    }
    const onBlur = (): void => {
      updateTactileRuntime({ altHeld: false })
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  })

  return {
    effectiveLockedKey,
    visibleOptions,
    allOptions,
    safePage,
    totalPages,
    deckOpen,
    soundOn,
    emojisOn,
    layout,
    pulse,
    sentFlash,
    charging,
    refreshing,
    lockPane,
    unlockPane,
    toggleDeck,
    closeDeck,
    playHoverTick,
    cyclePage,
    startCharge,
    releaseCharge,
    cancelCharge,
    toggleSound
  }
}
