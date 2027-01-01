import type { CSSProperties, JSX } from 'react'
import { useMemo, useState } from 'react'
import { CheckCircle2, CreditCard, DollarSign, Laptop, Layers, Maximize2, Mic, ShieldCheck, Sparkles, Terminal, Volume2, X } from 'lucide-react'
import { hideoutAgentProvider, projectOf, type HideoutPlanProvider, type HideoutPlanUsage, type HideoutSpendRow, type HideoutState } from '../../../shared/hideout'
import { ProjectIcon } from '../../../shared/project-icons'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { Button } from './Button'
import { money } from './HideoutReply'
import { ProviderIcon, providerIconFor, type ProviderIconId } from './ProviderIcon'

export type FlowMode = 'agents' | 'usage'

type NodeGlyph =
  | { kind: 'provider'; id: ProviderIconId }
  | { kind: 'project'; name: string; icon?: string; imageBase64?: string; color: string }
  | { kind: 'lucide'; name: 'terminal' | 'laptop' | 'layers' | 'card' | 'mic' | 'voice' | 'sparkles' | 'check' | 'shield' | 'dollar'; color: string }

interface SankeyNodeIn {
  id: string
  col: number
  label: string
  sub?: string
  color: string
  glyph?: NodeGlyph
  project?: string
  tone?: 'on_track' | 'needs_you' | 'stuck' | 'done'
}

type LinkState = 'churning' | 'waiting' | 'stuck' | 'idle'

interface SankeyLinkIn {
  id: string
  source: string
  target: string
  value: number
  activeCount: number
  waitingCount: number
  stuckCount: number
  state: LinkState
  detail: string
}

interface PlacedNode extends SankeyNodeIn {
  x: number
  y: number
  w: number
  h: number
  total: number
}

interface PlacedLink extends SankeyLinkIn {
  sx: number
  sy: number
  tx: number
  ty: number
  thickness: number
  sourceColor: string
  targetColor: string
  sourceLabel: string
  targetLabel: string
}

interface SankeyLayout {
  nodes: PlacedNode[]
  links: PlacedLink[]
  colX: number[]
}

const PROVIDER_META: Record<string, { label: string; color: string; planKey?: HideoutPlanProvider; glyph: NodeGlyph }> = {
  claude: { label: 'Claude', color: 'var(--orange)', planKey: 'claude', glyph: { kind: 'provider', id: 'claude' } },
  codex: { label: 'Codex', color: 'var(--green)', planKey: 'codex', glyph: { kind: 'provider', id: 'codex' } },
  cursor: { label: 'Cursor', color: 'var(--cyan)', glyph: { kind: 'lucide', name: 'terminal', color: 'var(--cyan)' } },
  antigravity: { label: 'Antigravity', color: 'var(--violet)', planKey: 'antigravity', glyph: { kind: 'provider', id: 'gemini' } },
  grok: { label: 'Grok', color: 'var(--on-surface)', planKey: 'grok', glyph: { kind: 'provider', id: 'grok' } },
  opencode: { label: 'OpenCode', color: 'var(--amber)', glyph: { kind: 'provider', id: 'opencode' } },
  other: { label: 'Agent', color: 'var(--cyan)', glyph: { kind: 'provider', id: 'auto' } }
}

function NodeIcon({ glyph, compact }: { glyph: NodeGlyph; compact: boolean }): JSX.Element {
  const iconSize = compact ? 13 : 16
  if (glyph.kind === 'provider') {
    return (
      <span className={`sk-tile ${compact ? 'sm' : ''}`}>
        <ProviderIcon id={glyph.id} size={iconSize} />
      </span>
    )
  }
  if (glyph.kind === 'project') {
    return (
      <span className={`sk-av ${compact ? 'sm' : ''}`} style={{ '--c': glyph.color } as CSSProperties}>
        {glyph.imageBase64 ? (
          <img src={`data:image/png;base64,${glyph.imageBase64}`} alt="" />
        ) : glyph.icon ? (
          <ProjectIcon id={glyph.icon} size={iconSize} />
        ) : (
          glyph.name[0]?.toUpperCase()
        )}
      </span>
    )
  }
  const lu = {
    terminal: <Terminal size={iconSize} />,
    laptop: <Laptop size={iconSize} />,
    layers: <Layers size={iconSize} />,
    card: <CreditCard size={iconSize} />,
    mic: <Mic size={iconSize} />,
    voice: <Volume2 size={iconSize} />,
    sparkles: <Sparkles size={iconSize} />,
    check: <CheckCircle2 size={iconSize} />,
    shield: <ShieldCheck size={iconSize} />,
    dollar: <DollarSign size={iconSize} />
  }[glyph.name]
  return (
    <span className={`sk-av ${compact ? 'sm' : ''}`} style={{ '--c': glyph.color } as CSSProperties}>
      {lu}
    </span>
  )
}

function spendGlyph(r: HideoutSpendRow): NodeGlyph {
  if (r.model) return { kind: 'provider', id: providerIconFor(r.model) }
  if (r.icon === 'mightymouse') return { kind: 'provider', id: 'mightymouse' }
  if (r.icon === 'mic') return { kind: 'lucide', name: 'mic', color: 'var(--cyan)' }
  if (r.icon === 'voice') return { kind: 'lucide', name: 'voice', color: 'var(--green)' }
  return { kind: 'lucide', name: 'sparkles', color: 'var(--amber)' }
}

const PROJECT_COLORS = ['var(--cyan)', 'var(--orange)', 'var(--violet)', 'var(--green)', 'var(--amber)']

function hashColor(name: string, palette: readonly string[]): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return palette[h % palette.length]
}

function planBadgeFor(providerKey: string, plans: HideoutPlanUsage[]): string | undefined {
  const planKey = PROVIDER_META[providerKey]?.planKey
  if (!planKey) return undefined
  const matching = plans.filter((p) => p.provider === planKey && p.windows.length > 0)
  if (!matching.length) return undefined
  const peak = Math.max(
    ...matching.map((p) => {
      const wk = p.windows.find((w) => w.name === 'week') ?? p.windows[0]
      return Math.round(wk?.usedPct ?? 0)
    })
  )
  return `${peak}% wk`
}

function buildAgentGraph(
  sessions: AgentRelaySessionInfo[],
  plans: HideoutPlanUsage[],
  verdicts: Record<string, string>,
  threeCol: boolean
): { nodes: SankeyNodeIn[]; links: SankeyLinkIn[]; colTitles: string[] } {
  const nodes = new Map<string, SankeyNodeIn>()
  const linkMap = new Map<string, SankeyLinkIn>()
  const projStats = new Map<string, { active: number; waiting: number; stuck: number; progressSum: number; progressN: number }>()

  const resolveState = (activeCount: number, waitingCount: number, stuckCount: number): LinkState =>
    stuckCount > 0 ? 'stuck' : waitingCount > 0 ? 'waiting' : activeCount > 0 ? 'churning' : 'idle'

  const addLink = (
    source: string,
    target: string,
    isActive: boolean,
    isWaiting: boolean,
    isStuck: boolean,
    detail: string
  ): void => {
    const id = `${source}->${target}`
    const prev = linkMap.get(id)
    if (prev) {
      prev.value += 1
      if (isActive) prev.activeCount += 1
      if (isWaiting) prev.waitingCount += 1
      if (isStuck) prev.stuckCount += 1
      prev.state = resolveState(prev.activeCount, prev.waitingCount, prev.stuckCount)
    } else {
      const ac = isActive ? 1 : 0
      const wc = isWaiting ? 1 : 0
      const sc = isStuck ? 1 : 0
      linkMap.set(id, {
        id,
        source,
        target,
        value: 1,
        activeCount: ac,
        waitingCount: wc,
        stuckCount: sc,
        state: resolveState(ac, wc, sc),
        detail
      })
    }
  }

  for (const s of sessions) {
    const provKey = hideoutAgentProvider(s)
    const meta = PROVIDER_META[provKey] ?? PROVIDER_META.other
    const provId = `p:${provKey}`
    if (!nodes.has(provId)) {
      nodes.set(provId, {
        id: provId,
        col: 0,
        label: meta.label,
        sub: planBadgeFor(provKey, plans),
        color: meta.color,
        glyph: meta.glyph
      })
    }

    const project = projectOf(s)
    const projId = `proj:${project}`
    const verdict = s.sessionId ? verdicts[s.sessionId] : undefined
    const isStuck = verdict === 'looping' || verdict === 'off_goal' || verdict === 'risky'
    const isWaiting = (s.waiting ?? 0) > 0 || verdict === 'needs_you'
    const isActive = !isStuck && !isWaiting && Boolean(s.busySince || !s.idleSince)
    const tone: SankeyNodeIn['tone'] = isStuck
      ? 'stuck'
      : isWaiting
        ? 'needs_you'
        : verdict === 'done'
          ? 'done'
          : 'on_track'
    const st = projStats.get(projId) ?? { active: 0, waiting: 0, stuck: 0, progressSum: 0, progressN: 0 }
    if (isActive) st.active += 1
    if (isWaiting) st.waiting += 1
    if (isStuck) st.stuck += 1
    if (s.progress !== undefined) {
      st.progressSum += s.progress
      st.progressN += 1
    }
    projStats.set(projId, st)

    const projColor = isStuck ? 'var(--red)' : isWaiting ? 'var(--amber)' : hashColor(project, PROJECT_COLORS)
    const existingProj = nodes.get(projId)
    if (!existingProj) {
      nodes.set(projId, {
        id: projId,
        col: threeCol ? 2 : 1,
        label: project,
        color: projColor,
        glyph: {
          kind: 'project',
          name: project,
          icon: s.project?.icon,
          imageBase64: s.project?.imageBase64,
          color: projColor
        },
        project,
        tone
      })
    } else {
      if (tone === 'stuck' || (tone === 'needs_you' && existingProj.tone !== 'stuck')) {
        existingProj.tone = tone
        existingProj.color = tone === 'stuck' ? 'var(--red)' : 'var(--amber)'
      }
      if (existingProj.glyph?.kind === 'project' && !existingProj.glyph.imageBase64 && s.project?.imageBase64) {
        existingProj.glyph = { ...existingProj.glyph, imageBase64: s.project.imageBase64, icon: s.project.icon }
      }
    }

    if (threeCol) {
      const modelLabel = s.model?.trim() || `${meta.label} default`
      const modelId = `m:${provKey}:${modelLabel}`
      if (!nodes.has(modelId)) {
        nodes.set(modelId, {
          id: modelId,
          col: 1,
          label: modelLabel,
          color: meta.color,
          glyph: meta.glyph
        })
      }
      addLink(provId, modelId, isActive, isWaiting, isStuck, `${meta.label} → ${modelLabel}`)
      addLink(modelId, projId, isActive, isWaiting, isStuck, `${modelLabel} → ${project}`)
    } else {
      addLink(provId, projId, isActive, isWaiting, isStuck, `${meta.label} → ${project}`)
    }
  }

  for (const [projId, st] of projStats) {
    const node = nodes.get(projId)
    if (!node) continue
    const pct = st.progressN > 0 ? `${Math.round((st.progressSum / st.progressN) * 100)}%` : ''
    if (st.stuck > 0) node.sub = `${st.stuck} stuck`
    else if (st.waiting > 0) node.sub = 'Needs you'
    else if (st.active > 0) node.sub = [st.active > 1 ? `${st.active} live` : 'Live', pct].filter(Boolean).join(' · ')
    else node.sub = pct || 'Idle'
  }

  return {
    nodes: [...nodes.values()],
    links: [...linkMap.values()],
    colTitles: threeCol ? ['Engines', 'Models', 'Projects'] : ['Engines', 'Projects']
  }
}

function buildUsageGraph(
  spend: HideoutSpendRow[],
  threeCol: boolean
): { nodes: SankeyNodeIn[]; links: SankeyLinkIn[]; colTitles: string[] } {
  const nodes = new Map<string, SankeyNodeIn>()
  const links: SankeyLinkIn[] = []
  const rows = spend.filter((r) => r.turns > 0).slice(0, 7)

  for (const r of rows) {
    const srcId = r.local ? 'src:local' : r.plan ? 'src:plan' : 'src:api'
    if (!nodes.has(srcId)) {
      const srcColor = r.local ? 'var(--green)' : r.plan ? 'var(--orange)' : 'var(--amber)'
      nodes.set(srcId, {
        id: srcId,
        col: 0,
        label: r.local ? 'On device' : r.plan ? 'Plan covered' : 'Pay as you go',
        color: srcColor,
        glyph: { kind: 'lucide', name: r.local ? 'laptop' : r.plan ? 'layers' : 'card', color: srcColor }
      })
    }

    const itemId = `item:${r.key}`
    const itemColor = r.local ? 'var(--cyan)' : r.plan ? 'var(--orange)' : 'var(--violet)'
    nodes.set(itemId, {
      id: itemId,
      col: 1,
      label: r.label,
      sub: r.usd > 0 ? money(r.usd) : 'free',
      color: itemColor,
      glyph: spendGlyph(r)
    })
    links.push({
      id: `${srcId}->${itemId}`,
      source: srcId,
      target: itemId,
      value: Math.max(1, r.turns),
      activeCount: Math.min(3, Math.max(1, Math.round(r.turns / 4))),
      waitingCount: 0,
      stuckCount: 0,
      state: 'churning',
      detail: `${r.label} · ${r.turns}x`
    })

    if (threeCol) {
      const outId = r.usd <= 0 ? 'out:free' : r.plan ? 'out:covered' : 'out:billed'
      if (!nodes.has(outId)) {
        const outColor = r.usd <= 0 ? 'var(--green)' : r.plan ? 'var(--cyan)' : 'var(--amber)'
        nodes.set(outId, {
          id: outId,
          col: 2,
          label: r.usd <= 0 ? 'Free' : r.plan ? 'Covered' : 'Billed',
          color: outColor,
          glyph: { kind: 'lucide', name: r.usd <= 0 ? 'check' : r.plan ? 'shield' : 'dollar', color: outColor }
        })
      }
      links.push({
        id: `${itemId}->${outId}`,
        source: itemId,
        target: outId,
        value: Math.max(1, r.turns),
        activeCount: Math.min(3, Math.max(1, Math.round(r.turns / 4))),
        waitingCount: 0,
        stuckCount: 0,
        state: 'churning',
        detail: `${r.label} → ${r.usd <= 0 ? 'Free' : money(r.usd)}`
      })
    }
  }

  return {
    nodes: [...nodes.values()],
    links,
    colTitles: threeCol ? ['Source', 'Tools & Models', 'Cost'] : ['Source', 'Tools & Models']
  }
}

function layoutSankey(
  rawNodes: SankeyNodeIn[],
  rawLinks: SankeyLinkIn[],
  width: number,
  height: number,
  padX: number,
  padTop: number,
  padBottom: number,
  nodeW: number,
  gap: number
): SankeyLayout {
  if (!rawNodes.length || !rawLinks.length) return { nodes: [], links: [], colX: [] }

  const colCount = Math.max(...rawNodes.map((n) => n.col)) + 1
  const usableW = width - padX * 2 - nodeW
  const colX = Array.from({ length: colCount }, (_, i) =>
    colCount === 1 ? padX : padX + (usableW * i) / (colCount - 1)
  )

  const inSum = new Map<string, number>()
  const outSum = new Map<string, number>()
  for (const l of rawLinks) {
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.value)
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.value)
  }

  const nodeTotal = (id: string): number => Math.max(inSum.get(id) ?? 0, outSum.get(id) ?? 0, 1)
  const usableH = Math.max(40, height - padTop - padBottom)
  const byCol = Array.from({ length: colCount }, (_, c) =>
    rawNodes.filter((n) => n.col === c).sort((a, b) => nodeTotal(b.id) - nodeTotal(a.id))
  )

  const placedMap = new Map<string, PlacedNode>()
  const placedNodes: PlacedNode[] = []

  byCol.forEach((col, c) => {
    const sum = col.reduce((acc, n) => acc + nodeTotal(n.id), 0)
    const totalGap = Math.max(0, col.length - 1) * gap
    const scale = sum > 0 ? Math.max(1, (usableH - totalGap) / sum) : 1
    const rawHeights = col.map((n) => Math.max(12, nodeTotal(n.id) * scale))
    const actualH = rawHeights.reduce((a, b) => a + b, 0) + totalGap
    const shrink = actualH > usableH ? (usableH - totalGap) / Math.max(1, actualH - totalGap) : 1
    const heights = rawHeights.map((h) => Math.max(8, h * shrink))
    const stackH = heights.reduce((a, b) => a + b, 0) + totalGap
    let y = padTop + Math.max(0, (usableH - stackH) / 2)

    col.forEach((n, idx) => {
      const h = heights[idx]
      const placed: PlacedNode = { ...n, x: colX[c], y, w: nodeW, h, total: nodeTotal(n.id) }
      placedMap.set(n.id, placed)
      placedNodes.push(placed)
      y += h + gap
    })
  })

  const srcCursor = new Map<string, number>()
  const tgtCursor = new Map<string, number>()
  const sortedLinks = [...rawLinks].sort((a, b) => {
    const sa = placedMap.get(a.source)?.y ?? 0
    const sb = placedMap.get(b.source)?.y ?? 0
    if (sa !== sb) return sa - sb
    return (placedMap.get(a.target)?.y ?? 0) - (placedMap.get(b.target)?.y ?? 0)
  })

  const placedLinks: PlacedLink[] = []
  for (const l of sortedLinks) {
    const s = placedMap.get(l.source)
    const t = placedMap.get(l.target)
    if (!s || !t) continue
    const sOut = Math.max(1, outSum.get(s.id) ?? s.total)
    const tIn = Math.max(1, inSum.get(t.id) ?? t.total)
    const sh = (l.value / sOut) * s.h
    const th = (l.value / tIn) * t.h
    const sOff = srcCursor.get(s.id) ?? 0
    const tOff = tgtCursor.get(t.id) ?? 0
    srcCursor.set(s.id, sOff + sh)
    tgtCursor.set(t.id, tOff + th)

    placedLinks.push({
      ...l,
      sx: s.x + s.w,
      sy: s.y + sOff + sh / 2,
      tx: t.x,
      ty: t.y + tOff + th / 2,
      thickness: Math.max(3, Math.min(sh, th) * 0.88),
      sourceColor: s.color,
      targetColor: t.color,
      sourceLabel: s.label,
      targetLabel: t.label
    })
  }

  return { nodes: placedNodes, links: placedLinks, colX }
}

function ribbonPath(l: PlacedLink): string {
  const dx = (l.tx - l.sx) * 0.52
  return `M ${l.sx.toFixed(1)} ${l.sy.toFixed(1)} C ${(l.sx + dx).toFixed(1)} ${l.sy.toFixed(1)}, ${(l.tx - dx).toFixed(1)} ${l.ty.toFixed(1)}, ${l.tx.toFixed(1)} ${l.ty.toFixed(1)}`
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function SankeySvg({
  nodes,
  links,
  colTitles,
  width,
  height,
  compact,
  hovered,
  onHover,
  onSelectProject
}: {
  nodes: SankeyNodeIn[]
  links: SankeyLinkIn[]
  colTitles: string[]
  width: number
  height: number
  compact: boolean
  hovered: string | null
  onHover: (id: string | null) => void
  onSelectProject?: (project: string) => void
}): JSX.Element {
  const padX = compact ? 138 : 216
  const padTop = compact ? 18 : 40
  const padBottom = compact ? 10 : 18
  const nodeW = compact ? 6 : 10
  const gap = compact ? 12 : 20
  const badge = compact ? 22 : 28
  const badgeGap = compact ? 7 : 10

  const layout = useMemo(
    () => layoutSankey(nodes, links, width, height, padX, padTop, padBottom, nodeW, gap),
    [nodes, links, width, height, padX, padTop, padBottom, nodeW, gap]
  )

  const related = useMemo(() => {
    if (!hovered) return null
    const ids = new Set<string>([hovered])
    for (const l of layout.links) {
      if (l.id === hovered || l.source === hovered || l.target === hovered) {
        ids.add(l.id)
        ids.add(l.source)
        ids.add(l.target)
      }
    }
    return ids
  }, [hovered, layout.links])

  const lastCol = colTitles.length - 1
  const gradPrefix = compact ? 'hfc' : 'hfx'

  return (
    <svg
      className={`sankey-svg ${compact ? 'compact' : 'expanded'}`}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Agent resource flow diagram"
    >
      <defs>
        <filter id={`${gradPrefix}-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation={compact ? '1.8' : '2.8'} result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {layout.links.map((l, idx) => (
          <linearGradient key={l.id} id={`${gradPrefix}-${idx}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={l.sourceColor} />
            <stop
              offset="100%"
              stopColor={l.state === 'stuck' ? 'var(--red)' : l.state === 'waiting' ? 'var(--amber)' : l.targetColor}
            />
          </linearGradient>
        ))}
      </defs>

      {!compact
        ? layout.colX.map((cx, i) => (
            <text
              key={colTitles[i]}
              x={i === 0 ? cx - 10 : i === lastCol ? cx + nodeW + 10 : cx + nodeW / 2}
              y={16}
              textAnchor={i === 0 ? 'end' : i === lastCol ? 'start' : 'middle'}
              className="sk-col"
            >
              {colTitles[i]}
            </text>
          ))
        : null}

      <g className="sk-links">
        {layout.links.map((l, idx) => {
          const d = ribbonPath(l)
          const lit = !related || related.has(l.id)
          const hot = hovered === l.id
          const pulseCount = l.state === 'churning' ? Math.min(3, Math.max(1, l.activeCount)) : l.state === 'idle' ? 0 : 1
          const dur = l.state === 'stuck' ? 3.8 : l.state === 'waiting' ? 3.2 : Math.max(1.5, 2.7 - l.activeCount * 0.25)
          const packetColor = l.state === 'stuck' ? 'var(--red)' : l.state === 'waiting' ? 'var(--amber)' : l.targetColor
          return (
            <g
              key={l.id}
              className={`sk-link st-${l.state} ${lit ? 'lit' : 'dim'} ${hot ? 'hot' : ''}`}
              onMouseEnter={() => onHover(l.id)}
              onMouseLeave={() => onHover(null)}
            >
              <path
                d={d}
                fill="none"
                stroke={`url(#${gradPrefix}-${idx})`}
                strokeLinecap="butt"
                style={{ strokeWidth: l.thickness }}
                className="sk-ribbon"
              />
              {l.state !== 'idle' ? (
                <path
                  d={d}
                  fill="none"
                  stroke={`url(#${gradPrefix}-${idx})`}
                  strokeDasharray={compact ? '5 16' : '8 24'}
                  style={{ strokeWidth: Math.max(1.2, Math.min(2.4, l.thickness * 0.22)) }}
                  className="sk-stream"
                />
              ) : null}
              {Array.from({ length: pulseCount }, (_, p) => (
                <circle
                  key={p}
                  r={compact ? 2.1 : 3.1}
                  fill={packetColor}
                  filter={`url(#${gradPrefix}-glow)`}
                  className="sk-packet"
                >
                  <animateMotion dur={`${dur.toFixed(2)}s`} begin={`${((dur / pulseCount) * p).toFixed(2)}s`} repeatCount="indefinite" path={d} />
                </circle>
              ))}
            </g>
          )
        })}
      </g>

      <g className="sk-nodes">
        {layout.nodes.map((n) => {
          const lit = !related || related.has(n.id)
          const isLeft = n.col === 0
          const isRight = n.col === lastCol
          const clickable = Boolean(!compact && n.project && onSelectProject)
          const hasSideIcon = Boolean(n.glyph && (isLeft || isRight))
          const iconX = isLeft ? n.x - badgeGap - badge : n.x + n.w + badgeGap
          const iconY = n.y + n.h / 2 - badge / 2
          const labelX = isLeft
            ? n.x - (hasSideIcon ? badgeGap * 2 + badge : compact ? 9 : 14)
            : isRight
              ? n.x + n.w + (hasSideIcon ? badgeGap * 2 + badge : compact ? 9 : 14)
              : n.x + n.w / 2
          const labelY = isLeft || isRight ? n.y + n.h / 2 : n.y - 10
          const anchor = isLeft ? 'end' : isRight ? 'start' : 'middle'
          const maxChars = compact ? 12 : 19

          return (
            <g
              key={n.id}
              className={`sk-node ${lit ? 'lit' : 'dim'} ${clickable ? 'click' : ''}`}
              onMouseEnter={() => onHover(n.id)}
              onMouseLeave={() => onHover(null)}
              onClick={
                clickable
                  ? (e) => {
                      e.stopPropagation()
                      if (n.project && onSelectProject) onSelectProject(n.project)
                    }
                  : undefined
              }
            >
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={compact ? 3 : 4}
                fill={n.color}
                className="sk-bar"
              />
              {hasSideIcon && n.glyph ? (
                <foreignObject x={iconX} y={iconY} width={badge} height={badge} className="sk-fo">
                  <NodeIcon glyph={n.glyph} compact={compact} />
                </foreignObject>
              ) : null}
              {!isLeft && !isRight && n.glyph ? (
                <foreignObject x={n.x + n.w / 2 - 76} y={n.y - 26} width={152} height={22} className="sk-fo">
                  <div className="sk-mid-pill">
                    <NodeIcon glyph={n.glyph} compact />
                    <span>{truncate(n.label, 16)}</span>
                  </div>
                </foreignObject>
              ) : (
                <text
                  x={labelX}
                  y={n.sub && (isLeft || isRight) ? labelY - (compact ? 4 : 6) : labelY + (isLeft || isRight ? 4 : 0)}
                  textAnchor={anchor}
                  className="sk-lbl"
                >
                  {truncate(n.label, maxChars)}
                </text>
              )}
              {(isLeft || isRight) && (
                <text
                  x={labelX}
                  y={n.sub ? labelY + (compact ? 9 : 12) : labelY + (compact ? 15 : 18)}
                  textAnchor={anchor}
                  className="sk-sub"
                >
                  {n.sub ?? `${n.total}`}
                </text>
              )}
            </g>
          )
        })}
      </g>
    </svg>
  )
}

export function HideoutFlowCard({
  sessions,
  hideout,
  highlightedProject,
  onHoverProject,
  onExpand
}: {
  sessions: AgentRelaySessionInfo[]
  hideout: HideoutState
  highlightedProject?: string | null
  onHoverProject?: (project: string | null) => void
  onExpand: () => void
}): JSX.Element {
  const [hovered, setHovered] = useState<string | null>(null)
  const useAgents = sessions.length > 0
  const graph = useMemo(
    () => (useAgents ? buildAgentGraph(sessions, hideout.plans, hideout.verdicts, false) : buildUsageGraph(hideout.spend, false)),
    [useAgents, sessions, hideout.plans, hideout.verdicts, hideout.spend]
  )

  const effectiveHover = hovered ?? (useAgents && highlightedProject ? `proj:${highlightedProject}` : null)
  const handleHover = (id: string | null): void => {
    setHovered(id)
    if (onHoverProject) {
      if (id?.startsWith('proj:')) onHoverProject(id.slice(5))
      else onHoverProject(null)
    }
  }

  const activeLink = effectiveHover ? graph.links.find((l) => l.id === effectiveHover) : undefined
  const activeNode = effectiveHover ? graph.nodes.find((n) => n.id === effectiveHover) : undefined
  const projectCount = useMemo(() => new Set(sessions.map((s) => projectOf(s))).size, [sessions])
  const statusText = activeLink
    ? `${activeLink.detail} (${activeLink.value})`
    : activeNode
      ? `${activeNode.label}${activeNode.sub ? ` · ${activeNode.sub}` : ''}`
      : useAgents
        ? `${sessions.length} ${sessions.length === 1 ? 'agent' : 'agents'} → ${projectCount} ${projectCount === 1 ? 'project' : 'projects'}`
        : `${hideout.today.answers} turns today`

  return (
    <section className="flow-card">
      <Button variant="bare" className="panel-tap" onClick={onExpand} title="Expand agent flow diagram (G)">
        <div className="ph">
          <span>{useAgents ? 'Agent flow' : 'Usage flow'}</span>
          <b>{useAgents ? sessions.length : hideout.spend.length}</b>
          <span className="flow-sub">{statusText}</span>
          <span className="exp-ico" aria-hidden>
            <Maximize2 size={12} />
          </span>
        </div>
        {graph.links.length ? (
          <div className="flow-box">
            <SankeySvg
              nodes={graph.nodes}
              links={graph.links}
              colTitles={graph.colTitles}
              width={448}
              height={152}
              compact
              hovered={effectiveHover}
              onHover={handleHover}
            />
          </div>
        ) : (
          <div className="empty">Start an agent to see where your AI resources flow.</div>
        )}
      </Button>
    </section>
  )
}

export function HideoutFlowFocus({
  sessions,
  hideout,
  onSelectProject,
  onClose
}: {
  sessions: AgentRelaySessionInfo[]
  hideout: HideoutState
  onSelectProject: (project: string) => void
  onClose: () => void
}): JSX.Element {
  const [mode, setMode] = useState<FlowMode>(() => (sessions.length ? 'agents' : 'usage'))
  const [hovered, setHovered] = useState<string | null>(null)
  const effectiveMode: FlowMode = mode === 'agents' && !sessions.length ? 'usage' : mode

  const graph = useMemo(
    () =>
      effectiveMode === 'agents'
        ? buildAgentGraph(sessions, hideout.plans, hideout.verdicts, true)
        : buildUsageGraph(hideout.spend, true),
    [effectiveMode, sessions, hideout.plans, hideout.verdicts, hideout.spend]
  )

  const providerCount = useMemo(() => new Set(sessions.map(hideoutAgentProvider)).size, [sessions])
  const projectCount = useMemo(() => new Set(sessions.map((s) => projectOf(s))).size, [sessions])

  const hoveredLink = hovered ? graph.links.find((l) => l.id === hovered) : undefined
  const hoveredNode = hovered ? graph.nodes.find((n) => n.id === hovered) : undefined
  const readout = hoveredLink
    ? `${hoveredLink.detail} · ${hoveredLink.value} ${effectiveMode === 'agents' ? (hoveredLink.value === 1 ? 'agent' : 'agents') : 'turns'}`
    : hoveredNode
      ? `${hoveredNode.label}${hoveredNode.sub ? ` · ${hoveredNode.sub}` : ''}${hoveredNode.project ? ' · click to inspect project' : ''}`
      : effectiveMode === 'agents'
        ? 'Hover any stream to trace the path. Click a project on the right to zoom in.'
        : 'Showing where today’s turns and spend went across local tools, plans, and APIs.'

  return (
    <div className="fcard flow-focus" style={{ '--flow-accent': 'var(--cyan)' } as CSSProperties}>
      <div className="fhead flow-head">
        <div>
          <div className="t">Resource Flow</div>
          <div className="s">
            {effectiveMode === 'agents'
              ? `${sessions.length} ${sessions.length === 1 ? 'agent' : 'agents'} across ${projectCount} ${projectCount === 1 ? 'project' : 'projects'} · ${providerCount} ${providerCount === 1 ? 'engine' : 'engines'}`
              : `${hideout.today.answers} answers today · ${hideout.today.usd ? money(hideout.today.usd) : '$0.00'} billed${hideout.today.planUsd ? ` · ${money(hideout.today.planUsd)} covered by plans` : ''}`}
          </div>
        </div>
        <div className="flow-actions">
          <div className="flow-tabs" role="tablist" aria-label="Flow view">
            <Button
              variant="bare"
              className={`flow-tab ${effectiveMode === 'agents' ? 'on' : ''}`}
              disabled={!sessions.length}
              onClick={() => {
                setHovered(null)
                setMode('agents')
              }}
            >
              Live agents
            </Button>
            <Button
              variant="bare"
              className={`flow-tab ${effectiveMode === 'usage' ? 'on' : ''}`}
              onClick={() => {
                setHovered(null)
                setMode('usage')
              }}
            >
              Today&apos;s usage
            </Button>
          </div>
          <Button variant="bare" className="fclose" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
      </div>

      {graph.links.length ? (
        <div className="flow-stage">
          <SankeySvg
            nodes={graph.nodes}
            links={graph.links}
            colTitles={graph.colTitles}
            width={976}
            height={420}
            compact={false}
            hovered={hovered}
            onHover={setHovered}
            onSelectProject={effectiveMode === 'agents' ? onSelectProject : undefined}
          />
        </div>
      ) : (
        <div className="empty">No flow data yet. Start an agent or ask MightyMouse something and watch it light up live.</div>
      )}

      <div className="flow-foot">
        <span>{readout}</span>
        <div className="flow-legend">
          <span className="fl-item">
            <i className="fl-dot live" />
            live
          </span>
          <span className="fl-item">
            <i className="fl-dot wait" />
            needs you
          </span>
          <span className="fl-item">
            <i className="fl-dot stuck" />
            stuck
          </span>
          <span className="flow-hint">
            <kbd>G</kbd> or <kbd>esc</kbd>
          </span>
        </div>
      </div>
    </div>
  )
}
