import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './components/Button'
import { IS_DEV } from '../../shared/env'

const CHUNK_LOAD_ERROR =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i
const RELOAD_KEY_PREFIX = 'mm.chunkReload.'
const RELOAD_WINDOW_MS = 15_000
const RELOAD_DELAYS_MS = [250, 750, 1500] as const

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return CHUNK_LOAD_ERROR.test(message)
}

export function clearChunkReloadState(route: string): void {
  try {
    sessionStorage.removeItem(`${RELOAD_KEY_PREFIX}${route}`)
  } catch {
    return
  }
}

export function scheduleChunkReload(route: string, error: unknown): boolean {
  if (!isChunkLoadError(error)) return false
  const key = `${RELOAD_KEY_PREFIX}${route}`
  let count = 0
  try {
    const raw = sessionStorage.getItem(key)
    if (raw) {
      const [prevCount, prevTs] = raw.split(':').map(Number)
      if (
        Number.isFinite(prevCount) &&
        Number.isFinite(prevTs) &&
        Date.now() - prevTs < RELOAD_WINDOW_MS
      ) {
        count = prevCount
      }
    }
    if (count >= RELOAD_DELAYS_MS.length) return false
    sessionStorage.setItem(key, `${count + 1}:${Date.now()}`)
  } catch {
    return false
  }
  const delay = RELOAD_DELAYS_MS[count]
  setTimeout(() => window.location.reload(), delay)
  return true
}

/**
 * Catches a render throw in ANY `?window=` route (see main.tsx) so the window
 * shows a recoverable message instead of a blank rectangle the user can only
 * escape by quitting.
 *
 * `crash-hook.ts` already reports `window.onerror`, but React swallows render
 * errors from that path — without a boundary they unmount the tree silently and
 * never reach public.errors. This reports them under the same shape, tagged
 * `react.render`, so both kinds land in one table.
 */

type Props = { route: string; children: ReactNode }
type State = { failed: boolean; message: string }

export class WindowBoundary extends Component<Props, State> {
  state: State = { failed: false, message: '' }

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, message: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (scheduleChunkReload(this.props.route, error)) {
      console.warn(`[boundary] ${this.props.route} retrying transient chunk load:`, error.message)
      return
    }
    if (IS_DEV) {
      try {
        window.api?.devUnpinForError?.()
      } catch {
        void 0
      }
    }
    console.error(`[boundary] ${this.props.route} failed to render:`, error)
    try {
      window.api?.reportError({
        kind: 'react.render',
        message: error.message || 'unknown',
        // componentStack points at the subtree that threw, which the JS stack
        // alone doesn't give us for a render error.
        stack: `${error.stack ?? ''}\n--- component stack ---${info.componentStack ?? ''}`,
        source: 'renderer',
        props: { route: this.props.route }
      })
    } catch {
      // Reporting must never throw from inside an error handler.
    }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div className="window-boundary">
        <p className="window-boundary__title">This window hit a snag.</p>
        <p className="window-boundary__body">
          Close it and open it again. We&rsquo;ve logged what happened.
        </p>
        <Button
          className="window-boundary__retry"
          onClick={() => {
            clearChunkReloadState(this.props.route)
            window.location.reload()
          }}
        >
          Try again
        </Button>
        {this.state.message ? <pre className="window-boundary__detail">{this.state.message}</pre> : null}
      </div>
    )
  }
}
