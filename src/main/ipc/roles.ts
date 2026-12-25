import { ipcMain } from 'electron'
import { CHANNELS } from '../../shared/ipc'
import type { RoleDispatchPayload, RoleRunRecord, RoleUpsertPayload } from '../../shared/roles'
import { buildProjectAtlas } from '../roles/atlas'
import {
  archiveRoleRun,
  bulkClearRoleRuns,
  deleteRole,
  deleteRoleRun,
  dispatchRoleRun,
  getRoleSnapshot,
  reconcileStaleRuns,
  rememberRoleRun,
  restoreRoleRuns,
  stopRoleRun,
  warmPinnedRoles
} from '../roles/runner'
import { ROLES_STORE } from '../roles/store'
import { startCodeSession } from './agent-relay'

const WARM_BOOT_DELAY_MS = 3_500

export function registerRolesHandlers(): void {
  reconcileStaleRuns()

  ipcMain.handle(CHANNELS.rolesSnapshot, () => getRoleSnapshot())

  ipcMain.handle(CHANNELS.rolesUpsert, (_, payload: RoleUpsertPayload) => {
    const saved = ROLES_STORE.upsert(payload)
    warmPinnedRoles()
    return { role: saved, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesDelete, (_, roleId: string) => {
    const ok = deleteRole(roleId)
    warmPinnedRoles()
    return { ok, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesReadMemory, (_, roleId: string) => ROLES_STORE.readMemory(roleId))

  ipcMain.handle(CHANNELS.rolesWriteMemory, (_, roleId: string, content: string) => {
    const saved = ROLES_STORE.writeMemory(roleId, content)
    return { memory: saved, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesRefreshAtlas, () => {
    buildProjectAtlas(true)
    warmPinnedRoles()
    return getRoleSnapshot()
  })

  ipcMain.handle(CHANNELS.rolesWarmAll, () => {
    warmPinnedRoles()
    return getRoleSnapshot()
  })

  ipcMain.handle(CHANNELS.rolesDispatch, (_, payload: RoleDispatchPayload) => {
    return dispatchRoleRun(payload)
  })

  ipcMain.handle(CHANNELS.rolesStop, (_, runId: string) => stopRoleRun(runId))

  ipcMain.handle(CHANNELS.rolesDeleteRun, (_, roleId: string, runId: string) => {
    const { ok, removed } = deleteRoleRun(roleId, runId)
    return { ok, removed, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(
    CHANNELS.rolesArchiveRun,
    (_, roleId: string, runId: string, archived: boolean) => {
      const ok = archiveRoleRun(roleId, runId, archived)
      return { ok, snapshot: getRoleSnapshot() }
    }
  )

  ipcMain.handle(CHANNELS.rolesRestoreRuns, (_, roleId: string, runs: RoleRunRecord[]) => {
    restoreRoleRuns(roleId, runs)
    return { ok: true, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesBulkClear, (_, roleId: string, kind: 'failed' | 'done') => {
    const removed = bulkClearRoleRuns(roleId, kind)
    return { removed, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesRemember, async (_, roleId: string, runId: string) => {
    const added = await rememberRoleRun(roleId, runId)
    return { added, snapshot: getRoleSnapshot() }
  })

  ipcMain.handle(CHANNELS.rolesSpinOff, async (_, roleId: string, runId: string) => {
    const run = ROLES_STORE.listRuns(roleId).find((r) => r.id === runId)
    if (!run) return { ok: false, reason: 'Run not found' }
    const message = [
      `Continue this task started by a MightyMouse specialist:`,
      `Original ask: ${run.prompt}`,
      run.output ? `Findings so far:\n${run.output.slice(0, 1500)}` : ''
    ]
      .filter(Boolean)
      .join('\n\n')
    return startCodeSession({
      project: run.projectName,
      cwd: run.projectPath,
      message,
      inApp: true
    })
  })

  setTimeout(() => {
    try {
      warmPinnedRoles()
    } catch {
      // ignore startup warm failure
    }
  }, WARM_BOOT_DELAY_MS)
}
