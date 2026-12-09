import { useEffect, useRef } from 'react'
import type { NavigatorContextAction } from '../../../shared/navigator-targets'

export function useNavigatorContext(
  sourceId: string,
  actions: NavigatorContextAction[],
  onRun: (actionId: string) => void
): void {
  const runRef = useRef(onRun)
  runRef.current = onRun
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  const serialized = JSON.stringify(actions)
  useEffect(() => {
    window.api?.navigator?.setContext(sourceId, actionsRef.current)
  }, [sourceId, serialized])

  useEffect(() => {
    const off = window.api?.navigator?.onRunContext((payload) => {
      if (payload.sourceId === sourceId) runRef.current(payload.actionId)
    })
    return () => {
      off?.()
      window.api?.navigator?.setContext(sourceId, [])
    }
  }, [sourceId])
}
