import { CONFIG } from '../shared/config'
import { LOCAL_BACKEND, MLX_BACKEND } from '../shared/model-label'
import { PROJECT_SEND_ROUTE_QUESTIONS, SEND_ROUTE_QUESTIONS, sendRouteOf, talkText, type SendRoute } from '../shared/talk'
import type { BackendId } from '../shared/types'
import { callJev } from './actions/decide-transport'
import { JEV_CONFIDENCE_FLOOR } from './voice-routing/jev-client'

export async function askSendRoute(message: unknown, inProject: boolean): Promise<SendRoute> {
  const body = { state: { payload: talkText(message) }, questions: inProject ? PROJECT_SEND_ROUTE_QUESTIONS : SEND_ROUTE_QUESTIONS }
  const result = await callJev(body, CONFIG.ACTIONS.SEND_ROUTE_TIMEOUT_MS)
  return (result && sendRouteOf(result.answers, inProject ? 0 : JEV_CONFIDENCE_FLOOR)) ?? (inProject ? 'agent' : 'chat')
}

/** Same, plus the on-device rule: local and mlx never call the decision service. */
export async function pickSendRouteFor(message: unknown, backend: BackendId | undefined, inProject: boolean): Promise<SendRoute> {
  if (!backend || backend === LOCAL_BACKEND || backend === MLX_BACKEND) return 'chat'
  try {
    return await askSendRoute(message, inProject)
  } catch {
    return inProject ? 'agent' : 'chat'
  }
}
