import { MIGHTY } from '../store/mighty'
import { devLog } from '../../shared/env'
import { mightyProjectForCwd } from '../../shared/relay-sessions'
import type { ChatProjectWire } from '../../shared/phone-remote-protocol'
import {
  decideTalk,
  talkRankingOf,
  TALK,
  TALK_MODE_CRITERIA,
  TALK_MODE_INSTRUCTIONS,
  type TalkCandidate,
  type TalkDecision
} from '../../shared/talk'
import { rankSinks, JEV_CONFIDENCE_FLOOR } from '../voice-routing/jev-client'
import { collectAgentSinks, type AgentSink } from '../voice-routing/agent-sinks'
import { collectNewAgentSinks, type NewAgentSink } from '../voice-routing/new-agent-sink'
import { readScreenContext, forRanking, forDelivery } from '../voice-routing/screen-context'
import { warmJev, canDecide } from '../actions/decide-transport'
import { projectImageBase64, warmProjectImages } from '../ipc/phone-remote-chat'

export type TalkSink = AgentSink | NewAgentSink

export interface TalkRoute extends TalkDecision {
  sinks: ReadonlyMap<string, TalkSink>
  screenHeader: string
}

function projectWire(cwd: string | undefined, fallback: string): ChatProjectWire {
  const project = mightyProjectForCwd(cwd, MIGHTY.listProjects())
  if (!project) return { name: fallback }
  return {
    name: project.name,
    icon: project.icon,
    imageBase64: projectImageBase64(project.imagePath)
  }
}

function agentDetail(sink: AgentSink): string {
  return [sink.branch, sink.activity].filter((part) => part !== '').join(' · ')
}

function candidateOf(sink: TalkSink): TalkCandidate {
  if (sink.kind === 'agent') {
    return {
      id: sink.id,
      kind: 'agent',
      label: sink.label,
      detail: agentDetail(sink),
      project: projectWire(sink.session.cwd, sink.project)
    }
  }
  return {
    id: sink.id,
    kind: 'new-agent',
    label: sink.label,
    detail: 'Starts fresh with just this',
    project: projectWire(sink.cwd, sink.project)
  }
}

function collectTalkSinks(): TalkSink[] {
  const agents = collectAgentSinks()
  const fresh = collectNewAgentSinks(
    collectAgentSinks({ includeStale: true }),
    MIGHTY.listProjects()
  )
  return [...agents, ...fresh]
}

const NAMES_AN_AGENT = /\b(agents?|claude|codex|(?<!\b(?:the|my|your|mouse|text)\s)cursor|opencode|terminal)\b/i

const saysWord = (said: string, name: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(said)

// Voice is talking to Mighty about the screen; a coding agent only gets it when the user names one.
function mentionedSinks(text: string, sinks: TalkSink[]): TalkSink[] {
  if (NAMES_AN_AGENT.test(text)) return sinks
  const said = text.toLowerCase()
  return sinks.filter((s) => [s.project, s.label].some((name) => name.length >= 3 && saysWord(said, name)))
}

export async function routeTalk(text: string, onlyIfNamed = false): Promise<TalkRoute> {
  warmJev()
  const all = collectTalkSinks()
  const sinks = onlyIfNamed ? mentionedSinks(text, all) : all
  const byId = new Map(sinks.map((s) => [s.id, s]))
  const projects = MIGHTY.listProjects()
  const svgPaths = sinks.map(
    (s) => mightyProjectForCwd(s.kind === 'agent' ? s.session.cwd : s.cwd, projects)?.imagePath
  )
  const [, screen] = await Promise.all([
    warmProjectImages(svgPaths),
    readScreenContext().catch(() => null)
  ])
  const candidates = sinks.map(candidateOf)
  const screenHeader = forDelivery(screen)

  if (candidates.length === 0 || !(await canDecide())) {
    return { ...decideTalk(candidates, null, JEV_CONFIDENCE_FLOOR), sinks: byId, screenHeader }
  }

  const ranking = await rankSinks(text, [], sinks, '', forRanking(screen), {
    state: {},
    questions: {
      [TALK.MODE_QUESTION]: {
        type: 'choice',
        instructions: TALK_MODE_INSTRUCTIONS,
        criteria: TALK_MODE_CRITERIA
      }
    }
  }).catch((err: unknown) => {
    devLog.warn('[talk] ranking failed', err)
    return null
  })
  const decision = decideTalk(candidates, talkRankingOf(ranking), JEV_CONFIDENCE_FLOOR)
  return { ...decision, sinks: byId, screenHeader }
}
