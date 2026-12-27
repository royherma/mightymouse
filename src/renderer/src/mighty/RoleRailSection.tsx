import { JSX, useEffect, useState } from 'react'
import {
  Bug,
  ChevronDown,
  ChevronRight,
  LifeBuoy,
  Plus,
  Rocket,
  Search,
  Shield,
  Sparkles,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon
} from 'lucide-react'
import type { RoleConfig, RoleIcon, RoleSnapshot } from '../../../shared/roles'
import { Button } from '../components/Button'
import { SPECIALISTS_MENU, showMenu } from '../components/sidebar-menus'
import { SidebarRow, SidebarSection } from './MightySidebar'

const ROLE_ICONS: Record<RoleIcon, LucideIcon> = {
  bug: Bug,
  rocket: Rocket,
  sparkles: Sparkles,
  'life-buoy': LifeBuoy,
  terminal: Terminal,
  search: Search,
  wrench: Wrench,
  shield: Shield,
  zap: Zap
}

export function RoleGlyph({
  role,
  size = 15
}: {
  role: Pick<RoleConfig, 'emoji' | 'icon'>
  size?: number
}): JSX.Element {
  const Icon = ROLE_ICONS[role.icon] ?? Zap
  return <Icon size={size} />
}

export function RoleRailSection({
  activeRoleId,
  active,
  onSelectRole,
  onCreateRole,
  onHide
}: {
  activeRoleId: string | null
  active: boolean
  onSelectRole: (roleId: string) => void
  onCreateRole: () => void
  onHide?: () => void
}): JSX.Element | null {
  const [snap, setSnap] = useState<RoleSnapshot | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [showMore, setShowMore] = useState(false)

  useEffect(() => {
    if (!window.api?.roles) return
    let alive = true
    void window.api.roles.getSnapshot().then((s) => {
      if (alive) setSnap(s)
    })
    const off = window.api.roles.onChanged((s) => {
      if (alive) setSnap(s)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  if (!snap) return null
  const pinned = snap.roles.filter((r) => r.pinned)
  const unpinned = snap.roles.filter((r) => !r.pinned)
  const shown = pinned.length > 0 ? pinned : snap.roles.slice(0, 3)
  const extra = pinned.length > 0 ? unpinned : snap.roles.slice(3)

  const renderRoleRow = (role: RoleConfig): JSX.Element => {
    const st = snap.states[role.id]
    const running = st?.activeRuns ?? 0
    const failed = (snap.runsByRole[role.id] ?? []).filter(
      (r) => !r.parentRunId && !r.archivedAt && r.status === 'error'
    ).length
    return (
      <SidebarRow
        key={role.id}
        icon={<RoleGlyph role={role} size={15} />}
        label={role.name}
        active={active && activeRoleId === role.id}
        title={role.description ? `${role.name} - ${role.description}` : role.name}
        trailing={
          running > 0 ? (
            <span className="flex items-center gap-1.5">
              <span className="text-[11px] font-[600] tabular-nums text-[var(--amber)]">
                {running}
              </span>
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[var(--amber)] animate-pulse"
                title="Working now"
              />
            </span>
          ) : failed > 0 ? (
            <span
              className="rounded-full px-1.5 py-0.5 text-[10px] font-[600] tabular-nums"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--red) 14%, transparent)',
                color: 'var(--red)'
              }}
              title={`${failed} failed ${failed === 1 ? 'issue' : 'issues'}`}
            >
              {failed}
            </span>
          ) : undefined
        }
        onClick={() => onSelectRole(role.id)}
      />
    )
  }

  return (
    <div
      className="shrink-0 px-2.5 pb-1"
      onContextMenu={(e) =>
        void showMenu(e, SPECIALISTS_MENU, {
          collapsed,
          toggleCollapsed: () => setCollapsed((v) => !v),
          manage: onCreateRole,
          hide: onHide
        })
      }
    >
      <div className="flex items-center justify-between pr-1">
        <SidebarSection
          label="Specialists"
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
        />
        <Button
          variant="icon"
          title="New or manage specialists"
          aria-label="New or manage specialists"
          onClick={onCreateRole}
        >
          <Plus size={13} />
        </Button>
      </div>
      {!collapsed && (
        <div className="flex flex-col gap-px">
          {shown.map(renderRoleRow)}
          {extra.length > 0 && (
            <>
              <Button
                variant="bare"
                onClick={() => setShowMore((v) => !v)}
                className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-[500] text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
              >
                {showMore ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span>
                  {showMore
                    ? 'Show fewer'
                    : `${extra.length} more (${extra.map((r) => r.name).join(', ')})`}
                </span>
              </Button>
              {showMore && extra.map(renderRoleRow)}
            </>
          )}
        </div>
      )}
    </div>
  )
}
