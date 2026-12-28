import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { MODEL_SOURCES } from '../../shared/model-sources'
import type { AgentChecklist, AgentTranscriptTurn, RepoGitState } from '../../shared/types'
import { repoGitState } from './repo-git'
import { readSessionChecklist } from './session-checklist'
import { readSessionTouched, readSessionTranscript } from './session-transcript'

const INLINE_FALLBACK_CHARS = 20_000
const MAX_EDITED_FILES = 30
const MAX_READ_FILES = 15
const MAX_TOOL_TEXT_CHARS = 240

export interface HandoffSourceSession {
  sessionId?: string
  cwd?: string
  label?: string
  stated?: string
  tldr?: string
  agent?: string
  model?: string
  projectName?: string
  facts?: { agent?: string; model?: string }
}

export interface SessionHandoffDraft {
  cwd: string
  project: string
  title: string
  fromProvider: string
  prompt: string
  handoffFile?: string
}

function formatTurn(turn: AgentTranscriptTurn): string {
  const text = turn.text.trim()
  if (turn.role === 'tool') {
    const files = turn.files?.length ? ` (${turn.files.slice(0, 6).join(', ')})` : ''
    const snippet = text.length > MAX_TOOL_TEXT_CHARS ? `${text.slice(0, MAX_TOOL_TEXT_CHARS)}…` : text
    return snippet || files ? `[Tools${files}] ${snippet}`.trim() : ''
  }
  const speaker = turn.role === 'you' ? 'User' : 'Previous agent'
  const files = turn.files?.length ? `\n[Attached: ${turn.files.join(', ')}]` : ''
  return `${speaker}:\n${text}${files}`.trim()
}

function formatChecklist(plan: AgentChecklist | undefined): string {
  if (!plan || (!plan.goal && plan.items.length === 0)) return ''
  const lines: string[] = ['## Goal & Checklist']
  if (plan.goal) lines.push(`Goal: ${plan.goal}`)
  for (const item of plan.items) {
    const mark = item.status === 'completed' ? '[x]' : item.status === 'in_progress' ? '[>]' : '[ ]'
    const waiting = item.waiting ? ' (waiting on user)' : ''
    lines.push(`- ${mark} ${item.label}${waiting}`)
  }
  return lines.join('\n')
}

function formatGit(git: RepoGitState | null): string {
  if (!git) return ''
  const lines: string[] = [
    '## Git State',
    `Branch: ${git.branch} (HEAD ${git.head.sha.slice(0, 8)} - ${git.head.subject})`
  ]
  if (git.ahead > 0) lines.push(`Unpushed commits (${git.ahead}, latest first): ${git.pending.join(', ')}${git.ahead > git.pending.length ? ' …' : ''}`)
  if (git.dirty > 0) lines.push(`Uncommitted changes: ${git.dirty} file(s), run \`git status\` to see them`)
  return lines.join('\n')
}

function formatFiles(edits: Record<string, number>, reads: Record<string, number>): string {
  const edited = Object.keys(edits).slice(0, MAX_EDITED_FILES)
  const read = Object.keys(reads)
    .filter((p) => !Object.hasOwn(edits, p))
    .slice(0, MAX_READ_FILES)
  if (edited.length === 0 && read.length === 0) return ''
  const lines: string[] = ['## Files Touched']
  if (edited.length > 0) lines.push(`Edited: ${edited.join(', ')}`)
  if (read.length > 0) lines.push(`Read: ${read.join(', ')}`)
  return lines.join('\n')
}

function saveHandoffFile(title: string, body: string): string | undefined {
  try {
    const dir = join(tmpdir(), 'mm-handoffs')
    mkdirSync(dir, { recursive: true })
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'session'
    const file = join(dir, `handoff-${slug}-${Date.now().toString(36)}.md`)
    writeFileSync(file, body, 'utf8')
    return file
  } catch {
    return undefined
  }
}

function providerLabel(session: HandoffSourceSession): string {
  const raw = (session.facts?.agent ?? session.agent ?? '').toLowerCase()
  const model = session.facts?.model ?? session.model
  const name =
    raw in MODEL_SOURCES
      ? MODEL_SOURCES[raw as keyof typeof MODEL_SOURCES].name
      : raw || 'previous agent'
  return model ? `${name} (${model})` : name
}

export async function buildSessionHandoff(session: HandoffSourceSession): Promise<SessionHandoffDraft | null> {
  const cwd = session.cwd?.trim() ?? ''
  if (!cwd) return null
  const project = session.projectName?.trim() || basename(cwd) || 'project'
  const title = session.tldr?.trim() || session.stated?.trim() || session.label?.trim() || project
  const fromProvider = providerLabel(session)

  const [turns, touched, git] = await Promise.all([
    Promise.resolve(readSessionTranscript(session)),
    readSessionTouched(session).catch(() => ({ edits: {}, reads: {}, deploys: [], asked: {} })),
    repoGitState(cwd).catch(() => null)
  ])
  const checklist = readSessionChecklist(session.sessionId)
  const formattedTurns = turns.map(formatTurn).filter(Boolean)
  const transcriptSection =
    formattedTurns.length > 0 ? `## Conversation So Far\n\n${formattedTurns.join('\n\n---\n\n')}` : ''

  const doc = [
    `# Conversation Handoff: ${title}`,
    `Handed off from: ${fromProvider}\nProject: ${project}\nFolder: ${cwd}`,
    formatGit(git),
    formatChecklist(checklist),
    formatFiles(touched.edits, touched.reads),
    transcriptSection
  ]
    .filter(Boolean)
    .join('\n\n')

  const handoffFile = saveHandoffFile(title, `${doc}\n`)
  const prompt = handoffFile
    ? `Continue the conversation from ${fromProvider} on "${title}" where it left off. Read the attached handoff file first for the full transcript, git state, goal, and touched files - then confirm you're caught up and pick up from there.`
    : `Continue this conversation handed off from ${fromProvider} on "${title}".\n\n${doc.slice(-INLINE_FALLBACK_CHARS)}`

  return {
    cwd,
    project,
    title,
    fromProvider,
    prompt,
    handoffFile
  }
}
