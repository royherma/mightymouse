import { open } from 'node:fs/promises'

export const MENTION_TAIL_BYTES = 4 * 1024 * 1024

async function tailOf(path: string, bytes: number): Promise<string> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const length = Math.min(size, bytes)
    const buffer = Buffer.alloc(length)
    await file.read(buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } finally {
    await file.close()
  }
}

function occurrences(text: string, needle: string): number {
  let count = 0
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count++
  return count
}

export async function mentionCounts(needle: string, files: string[], bytes = MENTION_TAIL_BYTES): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  for (const path of files) {
    try {
      counts.set(path, occurrences(await tailOf(path, bytes), needle))
    } catch {
      counts.set(path, 0)
    }
  }
  return counts
}
