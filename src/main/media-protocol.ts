/**
 * `media://` protocol — lets the renderer load capture artifacts (png/mp4/wav)
 * without disabling webSecurity or exposing the whole filesystem.
 *
 * Why a custom scheme: the renderer runs from http://localhost (dev) or a
 * file:// index (prod); neither can load arbitrary file:// paths. Rather than
 * read every image into a data URL over IPC (kills video/audio streaming), we
 * serve the file directly — but ONLY from under ~/MightyMouse/captures/, so a
 * crafted URL can never escape the captures dir.
 *
 * URL shape: `media://<absolute-path>`. A `standard` scheme REQUIRES a host, so
 * Chromium pulls the first path segment up into the host and lowercases it:
 * `media:///Users/x/a.png` → host `users`, pathname `/x/a.png`. We therefore
 * rebuild the absolute path as `/<host><pathname>` rather than trusting either
 * field alone — and the host is case-folded, so the rebuilt path won't match a
 * case-sensitive root. To stay robust we percent-encode the WHOLE path into a
 * single opaque segment under a fixed host (`media://file/<encoded-abs-path>`),
 * which Chromium leaves untouched. The renderer builds these via `mediaUrl()`.
 */
import { protocol } from 'electron'
import { createReadStream, existsSync, realpathSync, statSync } from 'fs'
import { homedir } from 'os'
import { basename, extname, resolve } from 'path'
import { Readable } from 'stream'
import { PATHS } from './store/paths'
import { PREFS } from './store/prefs'
import { screenshotDir } from './capture/os-screenshots'
import { listedAgentSessions } from './agent-relay/mcp/http-listener'

export const MEDIA_SCHEME = 'media'

// Capture artifacts are png / mp4 / wav only — map the extension to a MIME type
// so <img>/<video>/<audio> render instead of downloading. Default to octet.
const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac'
}

const AGENT_SCRATCH_ROOTS = ['/private/tmp/claude-', '/tmp/claude-']
export const SECRET_FILE = /(^\.env|\.pem$|\.key$|\.p8$|\.p12$|secret|credential|\.keychain)/i
// Do not block .claude/.codex here: .claude/artifacts/ media uses media:// and non-MIME extensions 403 below.
const FORBIDDEN_PATH =
  /(^|\/)(\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.scratch-local|\.config\/(gh|gcloud)|Library\/(Keychains|Cookies))(\/|$)|(^|\/)(auth-session\.json(\.plaintext\.bak)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.pub)?$/i

function safeRealpath(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

function isForbiddenMediaPath(p: string): boolean {
  return p.includes('..') || SECRET_FILE.test(basename(p)) || FORBIDDEN_PATH.test(p)
}

function agentFolderRoots(withSlash: (p: string) => string): string[] {
  return listedAgentSessions()
    .map((s) => s.cwd)
    .filter((cwd): cwd is string => !!cwd && cwd.split('/').filter(Boolean).length >= 3)
    .map(withSlash)
    .concat(AGENT_SCRATCH_ROOTS)
}

/** Must run BEFORE app.whenReady — privileged so <video>/<audio> can stream + seek. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        stream: true,
        supportFetchAPI: true,
        corsEnabled: true,
        bypassCSP: true
      }
    }
  ])
}

/** Wire the handler. Call after app.whenReady. */
export function registerMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, (request) => {
    let filePath: string
    try {
      const url = new URL(request.url)
      filePath = decodeURIComponent(url.pathname.replace(/^\//, ''))
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    if (!filePath || filePath.includes('\0') || isForbiddenMediaPath(filePath)) {
      return new Response('Forbidden', { status: 403 })
    }
    const withSlash = (p: string): string => (p.endsWith('/') ? p : p + '/')
    const expandRoot = (p: string): string[] => {
      const s = withSlash(p)
      const r = withSlash(safeRealpath(p))
      return r === s ? [s] : [s, r]
    }
    const appOwnedRoots = [
      PATHS.RUNS,
      PATHS.CAPTURES,
      PATHS.APP_ICONS,
      PATHS.FAVICONS,
      PATHS.LINK_PREVIEWS,
      PATHS.MIGHTY_PROJECT_IMAGES,
      PATHS.TMP,
      ...(PREFS.getOsScreenshots() ? [screenshotDir()] : [])
    ].flatMap(expandRoot)
    const userRoots = [homedir(), ...agentFolderRoots(withSlash)].flatMap((r) =>
      r.endsWith('-') ? [r] : expandRoot(r)
    )
    const allRoots = [...appOwnedRoots, ...userRoots]
    if (!allRoots.some((r) => filePath.startsWith(r))) {
      return new Response('Forbidden', { status: 403 })
    }
    if (!existsSync(filePath)) {
      return new Response('Not found', { status: 404 })
    }
    let realPath: string
    try {
      realPath = realpathSync(filePath)
    } catch {
      return new Response('Not found', { status: 404 })
    }
    if (isForbiddenMediaPath(realPath) || !allRoots.some((r) => realPath.startsWith(r))) {
      return new Response('Forbidden', { status: 403 })
    }
    if (statSync(realPath).isDirectory()) {
      return new Response('Not found', { status: 404 })
    }
    const ext = extname(realPath).toLowerCase()
    const underAppOwned = appOwnedRoots.some((r) => realPath.startsWith(r))
    if (!underAppOwned && !(ext in MIME)) {
      return new Response('Forbidden', { status: 403 })
    }

    const size = statSync(realPath).size
    const type = MIME[ext] ?? 'application/octet-stream'

    // The renderer runs on a different origin (http://localhost) than this scheme,
    // so a fetch()/XHR is a cross-origin read and is BLOCKED (status 0) unless we
    // opt in with CORS. The waveform decoder fetches the bytes itself, so this is
    // required — <video>/<audio> element loads succeed without it, fetch doesn't.
    const ACAO = 'Access-Control-Allow-Origin'

    // <video>/<audio> won't start until they can issue a Range request (seek +
    // progressive playback). Honor `Range: bytes=start-end` with a 206 partial
    // response; otherwise advertise range support and stream the whole file.
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0
        const end = match[2] ? parseInt(match[2], 10) : size - 1
        if (start > end || start >= size) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${size}`, [ACAO]: '*' }
          })
        }
        const slice = Readable.toWeb(createReadStream(realPath, { start, end })) as ReadableStream
        return new Response(slice, {
          status: 206,
          headers: {
            'Content-Type': type,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
            [ACAO]: '*'
          }
        })
      }
    }

    const body = Readable.toWeb(createReadStream(realPath)) as ReadableStream
    return new Response(body, {
      headers: {
        'Content-Type': type,
        'Content-Length': String(size),
        'Accept-Ranges': 'bytes',
        [ACAO]: '*'
      }
    })
  })
}
