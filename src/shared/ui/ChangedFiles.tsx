import { useMemo, useState, type JSX } from 'react'
import type { ChangedFile } from '../types'
import { Button } from './Button'
import { Input } from './Input'

const META_LINE = /^(index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index|rename (from|to) |Binary files )/
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/
const SENT_FLASH_MS = 2_500

type DiffLine = { text: string; line: number | null }
type CommentTarget = { path: string; line: number; index: number }

function formatLineComment(path: string, line: number, comment: string): string {
  return `\`${path}:${line}\` - ${comment.trim()}`
}

function splitPatch(patch: string): Map<string, DiffLine[]> {
  const rawByFile = new Map<string, string[]>()
  let current: string[] | null = null
  for (const line of patch.split('\n')) {
    const head = /^diff --git a\/.+? b\/(.+)$/.exec(line)
    if (head) {
      current = []
      rawByFile.set(head[1], current)
      continue
    }
    if (current && !META_LINE.test(line)) current.push(line)
  }
  const parsed = new Map<string, DiffLine[]>()
  for (const [path, rawLines] of rawByFile) parsed.set(path, parseDiffLines(rawLines))
  return parsed
}

function parseDiffLines(rawLines: string[]): DiffLine[] {
  let oldLine = 0
  let newLine = 0
  let inHunk = false
  return rawLines.map((text) => {
    const hunk = HUNK_HEADER.exec(text)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      inHunk = true
      return { text, line: null }
    }
    if (!inHunk || text.startsWith('\\')) return { text, line: null }
    if (text.startsWith('+')) {
      const line = newLine
      newLine += 1
      return { text, line }
    }
    if (text.startsWith('-')) {
      const line = oldLine
      oldLine += 1
      return { text, line }
    }
    const line = newLine
    oldLine += 1
    newLine += 1
    return { text, line }
  })
}

function lineTone(line: string): string {
  if (line.startsWith('@@')) return 'text-accent'
  if (line.startsWith('+')) return 'text-green'
  if (line.startsWith('-')) return 'text-red'
  return 'text-muted'
}

function Counts({ file }: { file: ChangedFile }): JSX.Element {
  if (file.added === undefined && file.removed === undefined) return <span className="text-muted">new</span>
  return (
    <span className="shrink-0 tabular-nums">
      {file.added ? <span className="text-green">+{file.added}</span> : null}
      {file.added && file.removed ? ' ' : null}
      {file.removed ? <span className="text-red">-{file.removed}</span> : null}
    </span>
  )
}

export function ChangedFiles({
  files,
  patch,
  truncated = false,
  empty = 'No file changes yet.',
  onCommentLine
}: {
  files: ChangedFile[]
  patch: string
  truncated?: boolean
  empty?: string
  onCommentLine?: (message: string, path: string, line: number) => Promise<boolean | void> | boolean | void
}): JSX.Element {
  const sections = useMemo(() => splitPatch(patch), [patch])
  const [open, setOpen] = useState<string | null>(files.length === 1 ? files[0].path : null)
  const [target, setTarget] = useState<CommentTarget | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sentKey, setSentKey] = useState<string | null>(null)

  if (files.length === 0) return <span className="text-sm text-muted">{empty}</span>
  const added = files.reduce((sum, f) => sum + (f.added ?? 0), 0)
  const removed = files.reduce((sum, f) => sum + (f.removed ?? 0), 0)

  const submit = async (): Promise<void> => {
    if (!target || !onCommentLine || sending) return
    const text = draft.trim()
    if (!text) return
    setSending(true)
    setFailed(false)
    const ok = await Promise.resolve(onCommentLine(formatLineComment(target.path, target.line, text), target.path, target.line)).catch(() => false)
    setSending(false)
    if (ok === false) {
      setFailed(true)
      return
    }
    const key = `${target.path}:${target.index}`
    setSentKey(key)
    setTarget(null)
    setDraft('')
    setTimeout(() => setSentKey((cur) => (cur === key ? null : cur)), SENT_FLASH_MS)
  }

  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="flex items-center justify-between gap-2 text-muted">
        <span>
          {files.length} file{files.length === 1 ? '' : 's'} changed <span className="text-green">+{added}</span>{' '}
          <span className="text-red">-{removed}</span>
        </span>
        {onCommentLine && <span>Tap a line to comment</span>}
      </div>
      <ul className="flex flex-col gap-1">
        {files.map((f) => {
          const lines = sections.get(f.path)
          const isOpen = open === f.path && lines !== undefined
          return (
            <li key={f.path} className="rounded-md bg-surface2">
              <Button
                variant="bare"
                className="flex w-full items-center justify-between gap-3 px-3 py-1 text-left hover:bg-surface3"
                onClick={() => setOpen(isOpen ? null : f.path)}
                disabled={lines === undefined}
                aria-expanded={isOpen}
              >
                <span className="min-w-0 truncate font-mono" title={f.path}>
                  {f.path}
                </span>
                <Counts file={f} />
              </Button>
              {isOpen && (
                <div className="max-h-72 overflow-auto border-t border-surface3 py-1.5 font-mono leading-snug">
                  {lines.map((entry, i) => {
                    const key = `${f.path}:${i}`
                    const isSelected = target?.path === f.path && target.index === i
                    const commentable = Boolean(onCommentLine && entry.line !== null)
                    return (
                      <div key={i}>
                        {commentable ? (
                          <Button
                            variant="bare"
                            className={`flex w-full items-baseline gap-2 whitespace-pre px-3 py-0.5 text-left hover:bg-surface3 ${isSelected ? 'bg-surface3' : ''} ${lineTone(entry.text)}`}
                            onClick={() => {
                              if (isSelected) {
                                setTarget(null)
                                return
                              }
                              setTarget({ path: f.path, line: entry.line as number, index: i })
                              setDraft('')
                              setFailed(false)
                            }}
                          >
                            <span className="w-8 shrink-0 select-none text-right tabular-nums text-muted opacity-70">
                              {entry.line}
                            </span>
                            <span>{entry.text || ' '}</span>
                            {sentKey === key && <span className="ml-auto shrink-0 font-sans text-green">Sent</span>}
                          </Button>
                        ) : (
                          <div className={`flex items-baseline gap-2 whitespace-pre px-3 py-0.5 ${lineTone(entry.text)}`}>
                            {entry.line !== null && (
                              <span className="w-8 shrink-0 select-none text-right tabular-nums text-muted opacity-70">
                                {entry.line}
                              </span>
                            )}
                            <span>{entry.text || ' '}</span>
                          </div>
                        )}
                        {isSelected && (
                          <form
                            className="flex flex-wrap items-center gap-1.5 border-y border-surface3 bg-surface1 px-3 py-2 font-sans"
                            onSubmit={(e) => {
                              e.preventDefault()
                              void submit()
                            }}
                          >
                            <span className="font-mono text-muted">
                              {f.path}:{entry.line}
                            </span>
                            <Input
                              autoFocus
                              value={draft}
                              onChange={(e) => setDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setTarget(null)
                              }}
                              placeholder="Tell the agent what to change on this line…"
                              className="min-w-40 flex-1 !min-h-7 !py-0.5 !text-xs"
                              disabled={sending}
                            />
                            <Button
                              type="submit"
                              variant="primary"
                              className="!min-h-7 !px-2.5 !text-xs"
                              disabled={sending || draft.trim() === ''}
                            >
                              {sending ? 'Sending…' : 'Send'}
                            </Button>
                            <Button
                              type="button"
                              variant="text"
                              className="!min-h-7 !px-2 !text-xs"
                              onClick={() => setTarget(null)}
                              disabled={sending}
                            >
                              Cancel
                            </Button>
                            {failed && <span className="w-full text-red">Couldn&apos;t send that comment.</span>}
                          </form>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {truncated && <span className="text-muted">The rest of the changes are too long to show here.</span>}
    </div>
  )
}
