/**
 * safe-storage.ts — thin wrapper over Electron's `safeStorage` for encrypting
 * sensitive local data (history rows, the auth session) at rest.
 *
 * WHY: `~/MightyMouse/` sits on the live, decrypted filesystem. FileVault covers
 * a powered-off stolen laptop, but NOT cloud-backup/sync agents (iCloud, Time
 * Machine, Dropbox, MDM) that read the live FS and upload plaintext. safeStorage
 * encrypts with a key the OS derives from the login Keychain (AES-256 on macOS,
 * Secure Enclave on Apple Silicon) — no password prompt, no extra dependency.
 *
 * LIMIT (documented on purpose): a blob is only decryptable on the SAME macOS user
 * + machine. Restore to a new Mac → decrypt fails. We surface that as a skipped row,
 * never a crash (decryptLine returns null). Callers MUST handle null.
 *
 * Line format on disk: `{"v":1,"d":"<base64 of the encrypted bytes>"}`. A bare JSON
 * line (no `v`/`d`) is treated as legacy plaintext, so a half-converted file reads fine.
 */

import * as electron from 'electron'

/** Schema version of an encrypted line envelope. Bump if the format changes. */
const ENVELOPE_VERSION = 1

interface EncryptedEnvelope {
  v: number
  d: string // base64 of safeStorage.encryptString output
}

/**
 * True when the OS can actually encrypt (always true for a logged-in macOS user;
 * can be false on some headless Linux setups). Callers fall back to plaintext when
 * this is false so the app never hard-depends on encryption being available.
 */
let cachedEncryptionAvailable: boolean | undefined

export function isEncryptionAvailable(): boolean {
  if (cachedEncryptionAvailable !== undefined) return cachedEncryptionAvailable
  let available: boolean
  try {
    available = electron.safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
  try {
    if (electron.app?.isReady?.()) cachedEncryptionAvailable = available
  } catch {
    return available
  }
  return available
}

/**
 * Encrypt one line of UTF-8 (typically a JSON string) into the envelope form.
 * Returns the original text unchanged if encryption is unavailable — never throws,
 * so a write can always proceed.
 */
export function encryptLine(plain: string): string {
  if (!isEncryptionAvailable()) return plain
  try {
    const buf = electron.safeStorage.encryptString(plain)
    const envelope: EncryptedEnvelope = { v: ENVELOPE_VERSION, d: buf.toString('base64') }
    return JSON.stringify(envelope)
  } catch (err) {
    console.error('safe-storage: encrypt failed, writing plaintext:', err)
    return plain
  }
}

/** True if a stored line is an encrypted envelope (vs legacy plaintext). */
function isEnvelope(value: unknown): value is EncryptedEnvelope {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as EncryptedEnvelope).v === ENVELOPE_VERSION &&
    typeof (value as EncryptedEnvelope).d === 'string'
  )
}

export function isEncryptedLine(line: string): boolean {
  const t = line.trim()
  if (t === '' || t[0] !== '{') return false
  try {
    return isEnvelope(JSON.parse(t))
  } catch {
    return false
  }
}

export function decryptLine(line: string): string | null {
  const t = line.trim()
  if (t === '') return ''
  if (t[0] !== '{') return line
  let parsed: unknown
  try {
    parsed = JSON.parse(t)
  } catch {
    return line
  }
  if (!isEnvelope(parsed)) return line
  if (!isEncryptionAvailable()) return null
  try {
    return electron.safeStorage.decryptString(Buffer.from(parsed.d, 'base64'))
  } catch (err) {
    console.error('safe-storage: decrypt failed, skipping row:', err)
    return null
  }
}

export function decodeJsonLine<T>(line: string): T | null {
  const t = line.trim()
  if (t === '' || t[0] !== '{') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(t)
  } catch {
    return null
  }
  if (!isEnvelope(parsed)) return parsed as T
  if (!isEncryptionAvailable()) return null
  try {
    const plain = electron.safeStorage.decryptString(Buffer.from(parsed.d, 'base64')).trim()
    return plain === '' ? null : (JSON.parse(plain) as T)
  } catch (err) {
    console.error('safe-storage: decrypt failed, skipping row:', err)
    return null
  }
}
