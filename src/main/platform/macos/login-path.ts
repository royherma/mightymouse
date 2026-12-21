import { execFile } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { homedir } from 'os'
import { CONFIG } from '../../../shared/config'
import { IS_DEV, devLog } from '../../../shared/env'
import { PATHS } from '../../store/paths'
import { setLoginShellPathDirs } from './resolve-binary'
import { bin as shellBin, pathPrefix } from './shell'

/**
 * Make the packaged app's PATH match the user's real interactive terminal.
 *
 * WHY: a GUI `.app` launched from Finder/Dock inherits a minimal `launchd` PATH —
 * it does NOT load the user's `.zshrc`/`.zprofile`, so user-local install dirs
 * (`~/.local/bin`, nvm, asdf, pyenv…) are invisible. In `npm run dev` the app
 * inherits the terminal's full PATH, so this never bites in dev — only in the
 * installed build. Symptom: `codex` at `~/.local/bin/codex` reads as "not found",
 * and `claude auth status` can't see the CLI's own auth because the child spawns
 * with the wrong environment. Both trace back to PATH.
 *
 * FIX: once, at startup, ask the user's login shell for its real PATH and merge it
 * into `process.env.PATH`. Every downstream spawn (resolve-binary, the auth probe,
 * runner.ts, prewarm) reads `process.env.PATH` via `shellEnv()`, so fixing it here
 * fixes all of them with no signature changes.
 *
 * Additive + idempotent: we only ever APPEND dirs the current PATH lacks, never
 * replace it, and running twice is a no-op. Safe to call unconditionally.
 */

let applied = false

/** Dirs we always want on PATH even if the login-shell probe fails (best-effort floor). */
function guaranteedUserDirs(): string[] {
  const home = homedir()
  return [
    join(home, '.local', 'bin'),
    join(home, 'bin'),
    ...pathPrefix.split(':').filter(Boolean)
  ]
}

function readCachedPathDirs(): string[] {
  try {
    return readFileSync(PATHS.LOGIN_PATH_CACHE, 'utf-8').trim().split(':').filter(Boolean)
  } catch {
    return []
  }
}

function appendPathDirs(dirs: string[]): string[] {
  const current = (process.env.PATH || '').split(':').filter(Boolean)
  const seen = new Set(current)
  const additions: string[] = []
  for (const dir of dirs) {
    if (!seen.has(dir) && existsSync(dir)) {
      seen.add(dir)
      additions.push(dir)
    }
  }
  if (additions.length > 0) process.env.PATH = [...current, ...additions].join(':')
  return additions
}

export function applyLoginShellPath(): void {
  if (applied) return
  applied = true

  const probeEnv = { ...process.env }
  const cached = readCachedPathDirs()
  if (cached.length > 0) setLoginShellPathDirs(cached)
  const additions = appendPathDirs([...cached, ...guaranteedUserDirs()])
  if (additions.length > 0 && IS_DEV) {
    devLog.log('[login-path] appended to PATH:', additions.join(', '))
  }

  execFile(
    shellBin,
    ['-lc', 'echo -n "$PATH"'],
    { encoding: 'utf-8', timeout: CONFIG.LOGIN_PATH_TIMEOUT_MS, env: probeEnv },
    (err, out) => {
      if (err || !out) return
      const trimmed = out.trim()
      if (!trimmed) return
      try {
        mkdirSync(dirname(PATHS.LOGIN_PATH_CACHE), { recursive: true })
        writeFileSync(PATHS.LOGIN_PATH_CACHE, trimmed, 'utf-8')
      } catch (writeErr) {
        void writeErr
      }
      const fresh = trimmed.split(':').filter(Boolean)
      setLoginShellPathDirs(fresh)
      const late = appendPathDirs(fresh)
      if (late.length > 0 && IS_DEV) {
        devLog.log('[login-path] async appended to PATH:', late.join(', '))
      }
    }
  )
}
