// offer.ts — the one function the capture path calls.
//
// Kept apart from route-voice.ts so the capture path imports a single boolean
// promise and knows nothing about sinks, Jev or card windows. Returns TRUE only
// when the routing card actually took responsibility for delivering the text;
// every other outcome returns false and the caller's normal paste runs.
import { randomUUID } from 'crypto'
import { basename } from 'path'
import {
  closeVoiceRouteCard,
  openVoiceRouteCard,
  sendActionCard,
  sendVoiceRouteResult,
  showVoiceRouteCard
} from '../voice-route-window'
import { armGrace, finishMatching, setPendingRoute, startMatching, WATERFALL_GRACE_MS } from '../ipc/voice-routing'
import { routeVoiceNote } from './route-voice'
import { screenshotThumb } from './screenshot-attach'
import type { RankedHelper } from './route-voice'
import { proposeActions, expireProposals } from '../actions/engine'
import { takeDecideFailure } from '../actions/decide-transport'
import { CONFIG } from '../../shared/config'
import { PREFS } from '../store/prefs'
import { devLog } from '../../shared/env'

/** First line of the transcript, for the card's "routing this" line. */
function previewOf(transcript: string): string {
  const firstLine = transcript.trim().split('\n')[0] ?? ''
  return firstLine.length > 90 ? `${firstLine.slice(0, 89)}…` : firstLine
}

/** Band titles the skeleton draws, in the order VoiceRouteApp stacks them. Read
 *  from the same two toggles route-voice.ts branches on, so the placeholder has
 *  the shape the real answer will have and the card does not re-lay-out when the
 *  rows land. Titles must match the ones VoiceRouteApp builds its columns with. */
function pendingBands(): string[] {
  const bands: string[] = []
  if (PREFS.getVoiceRoutingAgents()) bands.push('Agents', 'New agent')
  if (PREFS.getVoiceRoutingSkills()) bands.push('Skills')
  return bands.length > 0 ? bands : ['Apps']
}

/** In 'hover' mode the transcript waits here instead of being ranked, until the
 *  user hovers the HUD card and clicks "voice route". Only ever one: a second
 *  recording's transcript replaces the first, and the first was already pasted
 *  normally (hover mode never suppresses the paste), so nothing is lost. */
let held: { runId: string; transcript: string } | null = null

/** True when this runId still has a transcript waiting for a hover click. */
export function heldTranscript(runId: string): string {
  return held && held.runId === runId ? held.transcript : ''
}

export function holdForHover(runId: string, transcript: string): void {
  held = { runId, transcript }
}

/**
 * Rank the held transcript NOW and show the card, because the user asked for it
 * from the HUD. Returns false when there was nothing held or the ranking failed
 * — the transcript is on the clipboard and was already pasted either way, so a
 * failure here costs the user nothing beyond the card not appearing.
 */
export async function routeHeldTranscript(runId: string): Promise<boolean> {
  const transcript = heldTranscript(runId)
  if (transcript === '') return false
  held = null
  // Hover mode already pasted this transcript the normal way, so the card must
  // not paste it again if the user walks away from it.
  return showRouteFor(runId, transcript, true)
}

export async function offerVoiceRoute(
  runId: string,
  transcript: string,
  routeNow = false,
  submitNow = false,
  autoSend = false,
  startScreenshotPath = '',
  captureEndShot = false
): Promise<boolean> {
  if (PREFS.getVoiceRoutingMode() === 'hover' && !routeNow && !autoSend) {
    holdForHover(runId, transcript)
    return false
  }
  return showRouteFor(
    runId,
    transcript,
    routeNow || autoSend,
    false,
    submitNow,
    autoSend,
    startScreenshotPath,
    captureEndShot
  )
}

let failed: { runId: string; transcript: string; fromHistory: boolean } | null = null

// skipReleasePaste: the caller already pasted the words, so a dismissed card must not repeat it.
export async function retryFailedRoute(runId: string): Promise<boolean> {
  if (!failed || failed.runId !== runId) return false
  const { transcript, fromHistory } = failed
  failed = null
  return showRouteFor(runId, transcript, true, fromHistory)
}

export async function routeHistoryText(text: string): Promise<boolean> {
  if (text.trim() === '') return false
  return showRouteFor(randomUUID(), text, true, true)
}

async function showRouteFor(
  runId: string,
  transcript: string,
  skipReleasePaste = false,
  fromHistory = false,
  forceSubmit = false,
  autoSend = false,
  startScreenshotPath = '',
  captureEndShot = false
): Promise<boolean> {
  const stack = autoSend || PREFS.getVoiceRoutingMode() === 'waterfall'
  openVoiceRouteCard(
    { runId, preview: previewOf(transcript), bands: pendingBands(), autoSend: stack },
    stack
  )
  startMatching(runId)
  try {
    const route = await routeVoiceNote(
      runId,
      transcript,
      fromHistory,
      autoSend || skipReleasePaste,
      startScreenshotPath,
      captureEndShot
    )
    if (!finishMatching(runId)) {
      expireProposals(runId)
      return skipReleasePaste
    }
    console.log(
      `[actions] ${runId} card=${route?.actionCard ? route.actionCard.proposals.length + ' proposals' : 'none'} ranked=${route?.ranked.length ?? 0} helpers=${route?.rankedHelpers.length ?? 0}`
    )
    if (route?.actionCard) sendActionCard(route.actionCard)
    if (!route || (route.ranked.length === 0 && route.rankedHelpers.length === 0)) {
      if (route?.actionCard?.isCommand) return true
      const failure = route === null ? takeDecideFailure() : ''
      if (failure !== '') {
        sendVoiceRouteResult({
          runId,
          ok: false,
          submitted: false,
          appName: '',
          canGo: false,
          canRetry: true,
          reason: failure
        })
        failed = { runId, transcript, fromHistory }
        return false
      }
      closeVoiceRouteCard(runId)
      return false
    }

    setPendingRoute(
      {
        runId,
        transcript,
        sinks: route.ranked.map((r) => r.sink),
        helpers: route.rankedHelpers.map((r) => r.sink),
        suggestedSinkId: route.suggestedSinkId,
        suggestedHelperId: route.suggestedHelperId,
        screenshotPath: route.screenshotPath,
        screenHeader: route.screenHeader,
        skipReleasePaste,
        submitNow: route.submitNow || forceSubmit || autoSend,
        autoSend
      },
      stack
    )

    if (route.rankingNote) {
      failed = { runId, transcript, fromHistory }
    }
    showVoiceRouteCard({
      runId,
      options: route.ranked.map((r) => ({
        sinkId: r.sink.id,
        label: r.sink.label,
        appName: r.sink.appName,
        percent: r.percent
      })),
      helperOptions: route.rankedHelpers.map((r) => ({
        sinkId: r.sink.id,
        label: r.sink.label,
        kind: r.sink.kind,
        description: r.sink.description,
        percent: r.percent,
        project: 'project' in r.sink ? r.sink.project : '',
        branch: 'branch' in r.sink ? r.sink.branch : '',
        cwd: r.sink.kind === 'agent' ? (r.sink.session.cwd ?? '') : 'cwd' in r.sink ? r.sink.cwd : '',
        activity: 'activity' in r.sink ? r.sink.activity : ''
      })),
      suggestedHelperId: route.suggestedHelperId,
      suggestedSinkId: route.suggestedSinkId,
      confident: route.confident,
      submitNow: route.submitNow || forceSubmit || autoSend,
      autoSend,
      autoSendEligible: route.autoSendEligible,
      graceMs: WATERFALL_GRACE_MS,
      offerGoTo: PREFS.getVoiceRoutingGoTo(),
      screenshotName: route.screenshotPath === '' ? '' : basename(route.screenshotPath),
      screenshotThumb: screenshotThumb(route.screenshotPath),
      preview: previewOf(transcript),
      rankingNote: route.rankingNote,
      picks: route.picks,
      latencyMs: route.latencyMs,
      newAgentHost: await newAgentHostName(route.rankedHelpers),
      sent: {
        appName: route.screen?.appName ?? '',
        title: route.screen?.title ?? '',
        url: route.screen?.url ?? '',
        screenshotName: route.screenshotPath === '' ? '' : basename(route.screenshotPath),
        transcript
      }
    })
    if (autoSend && route.autoSendEligible) armGrace(runId)
    return true
  } catch (err) {
    if (!finishMatching(runId)) return skipReleasePaste
    devLog.warn('[routing] offer failed, falling back to plain paste:', err)
    closeVoiceRouteCard(runId)
    return false
  }
}

// Opens the card only AFTER the engine proposes something: unlike a dictation
// nobody asked for this one, so opening first would flash an empty panel.
export async function offerIdleActions(): Promise<boolean> {
  const runId = randomUUID()
  const card = await proposeActions(runId, 'idle', '')
  if (!card || card.proposals.length === 0) {
    expireProposals(runId)
    return false
  }
  openVoiceRouteCard({ runId, preview: '', bands: [] })
  sendActionCard(card)
  return true
}

async function newAgentHostName(helpers: readonly RankedHelper[]): Promise<string> {
  return helpers.some((h) => h.sink.kind === 'new-agent') ? CONFIG.APP_NAME : ''
}
