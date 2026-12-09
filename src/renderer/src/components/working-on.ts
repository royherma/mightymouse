const SAID_LINES = 3
const SAID_CHARS = 280

export function workingOn(tldr: string | undefined, said: string | undefined): string {
  const recap = tldr?.trim()
  if (recap) return recap
  const text = said?.trim()
  if (!text) return 'Nothing reported yet.'
  const clipped = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, SAID_LINES)
    .join('\n')
  if (clipped.length <= SAID_CHARS) return clipped
  return `${clipped.slice(0, SAID_CHARS).trimEnd()}…`
}
