export interface ActResult {
  summary: string
  outputPath?: string | null
}

export function cleanOutput(text: string): string {
  if (!text) return ''
  let cleaned = text.trim()
  // Clean em and en dashes per house style rules
  cleaned = cleaned.replace(/\u2014/g, ' ') // em dash -> space
  cleaned = cleaned.replace(/\u2013/g, '-') // en dash -> hyphen
  return cleaned
}

export function parseClaudeJsonOutput(raw: string): string | null {
  if (!raw || raw.trim() === '') return null
  const trimmed = raw.trim()

  // Try standard JSON array parsing
  try {
    const parsed = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      for (let i = parsed.length - 1; i >= 0; i--) {
        const el = parsed[i]
        if (el && el.type === 'result' && typeof el.result === 'string') {
          return el.result
        }
      }
    }
  } catch {
    void 0
  }

  // Fallback: try newline-separated JSON (NDJSON)
  try {
    const lines = trimmed.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim()
      if (line === '') continue
      try {
        const el = JSON.parse(line)
        if (el && el.type === 'result' && typeof el.result === 'string') {
          return el.result
        }
      } catch {
        continue
      }
    }
  } catch {
    return null
  }

  return null
}

export function parseActResult(text: string): ActResult | null {
  if (!text) return null
  const lines = text.split('\n')
  let content: string | null = null
  for (const line of lines) {
    const m = line.trim().match(/^[*_`>\-\s]*ACT_RESULT:[*_`\s]*(.*)$/)
    if (m) content = m[1]
  }
  if (content === null) return null

  const parts = content.split('|')
  let summary = ''
  let outputPath = ''

  if (parts.length >= 1) {
    summary = parts[0].replace(/[*_`]+$/, '').trim()
  }
  if (parts.length >= 2) {
    const outPart = parts[1].replace(/[*_`]+$/, '').trim()
    if (outPart.startsWith('OUTPUT:')) {
      outputPath = outPart.substring('OUTPUT:'.length).trim()
    } else {
      outputPath = outPart
    }
  }

  return {
    summary,
    outputPath: outputPath !== '' ? outputPath : null
  }
}
