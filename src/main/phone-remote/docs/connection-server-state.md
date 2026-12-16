# Phone Remote: Connection, Multi-device, Server & Prefs

## An adapter's AppleScript must degrade field-by-field, not all-or-nothing

`src/main/platform/macos/app-context/` reads other apps over Apple events. Those apps ship on their own
release cadence (cmux was v0.64 when its adapter was written), so a property WILL disappear.

- **Wrap a young/optional property in its own AppleScript `try`.** Unwrapped, one renamed
  property fails the whole script, `runOsa` returns `null`, and the bar falls back to a bare
  app chip on an app it could otherwise navigate perfectly. Losing a badge is the right price;
  losing the tab list is not.
- **A `try` that yields an empty field changes your parse arithmetic.** cmux's fixed-width
  records are read in quads: an empty LAST field leaves nothing after the final separator, so
  `n + 3 < length` silently drops the whole last record. The bound is `n + 3 <= length`. A
  test caught this; reading the code did not.
- **Decoration reads from a session file are never load-bearing.** Titles/paths joined out of
  an app's own JSON must fall back to a positional label (`Terminal 3`) and leave navigation —
  driven entirely by AppleScript ids — intact when the file is missing, stale, or corrupt.
- **Verify an id join live before relying on it** (cmux: 8/8 tabs, 11/11 terminals), and check
  the app is not already abbreviating the field you are about to shorten — cmux names an
  unrenamed tab `…/Desktop/Development/foo`, which is neither an absolute nor a `~` path.
- `cmux.test.ts` locks not-installed / no-windows / old-build / corrupt-session. Run it when
  touching any adapter.


## A revoked phone must not retry — state the reason, never infer it

Disconnecting a phone from the Mac (Settings → X, or "Forget paired devices") and losing the
single-socket race both closed the socket with a bare `4401 unauthorized`. The phone told them
apart by `everOpened` — "did this socket ever connect" — which is right for an eviction and
exactly backwards for a revoke, since a revoke by definition arrives on a live, long-open
session. So a just-disconnected phone kept its deleted credential and retried forever.

- **The dead end was total.** `PairDeviceForm` — the recovery — only renders once retrying
  stops, so the loop made its own fix unreachable. Reinstalling didn't help either: the
  credential is in `localStorage` and survives it. Reported as "no way to reset on the iPhone".
- **Clearing storage alone was not enough** (historical — the token layer is deleted now): the
  token reader preferred the URL's `?t=`, so a Safari tab handed the same dead token back on the
  next attempt until the clear also stripped the query param. If a credential ever rides a URL
  again, the clear must strip the URL copy too.
- **Retrying costs the way out.** Five refusals in 60s trip the per-IP limiter, which also
  guards `POST /pair` — the one call that recovers the phone. A retry loop starves its own fix
  (same shape as memory `one-limiter-bucket-starves-recovery`).
- The Mac now closes stating a `BlockedReason` verbatim in `event.reason`, and the client only
  reads it — `useConnection.ts`'s `onclose` casts the string and dispatches, with no inference
  step to get wrong. **Any new branch that re-derives the Mac's intent from timing is this bug
  again** — the server states it, so read what it said. (`decideUnauthorized()` /
  `unauthorized-recovery.ts` were the old inference layer and are deleted.)


## Multi-device: a close with no reason becomes a kick war

Two phones did not "replace" each other — they **alternated every ~1s, forever**, neither
usable. The eviction closed with a bare `activeSocket.close()`: no code, no reason. That
arrives as **1005**, which misses the `4401` branch and lands in the generic
"can't reach your Mac" retry — and `onopen` had already reset `attempt` to 0, so the evicted
phone came back on the ladder's 1s rung and evicted the device that just evicted it.

- **Any close a client can retry through needs a stated reason.** Same lesson as the revoke
  above, one close later: eviction was the one path still shipping nothing. Conflicts close
  `4409` + `superseded`/`busy` — never `4401`, which would make a perfectly valid credential
  look revoked.
- **Every conflict recovery is a BUTTON, never the backoff ladder.** `transition()` has no edge
  from `blocked` back to `connecting` except an explicit `retry` event, and `conflictReason()`
  fails toward `mac-busy` for anything it doesn't recognize — a war needs both sides
  auto-retrying, so neither side may. `eviction-war.test.ts` locks that no reason resolves to
  a retry.
- **`onVisible` is the auto-reconnect that bypasses your gate.** Picking the phone up counts as
  "try now" and re-entered the war from the busy screen. It now retries only from
  `disconnected` or `blocked/mac-unreachable`, and reads `connStateRef` — not state — because
  the WS effect closes over the first render.
- **A newcomer must not silently steal an in-use session.** `decideTakeover` refuses inside
  `TAKEOVER_GRACE_MS` (20s) of real input; past it the session is idle and hands over
  silently. The connect-time `getSensitivity`/`getLayoutPrefs` burst is excluded from
  "input" — counting it would make every reconnecting phone look busy.
- **The takeover flag rides `sessionStorage` + the WS URL, not a WS message** — a refused
  phone has no socket to send one on, and an installed PWA reloads with no query string.
- The blocked screens render **before** the boot gate: a refused newcomer has
  `everConnected === false` and would otherwise sit on "Connecting…" with no way through.
  That ordering is also what lets `boot-gate.ts` suppress the gate for a *returning* device
  (`showBootGate`, keyed on a stored credential) without stranding a revoked one — every
  no-way-through case has already returned above it. Keep new gates below those screens.


## One connection state, one place — don't add a second

`connection-state.ts` holds the whole answer to "am I connected": a 4-state union
(`connecting` | `connected` | `blocked` | `disconnected`), a `BlockedReason` of exactly 5
values, and `transition()`, the only function allowed to produce a state. `useConnection.ts`
owns the socket and is the only caller. This replaced **seven** independent sources of truth
that disagreed with each other.

- **Never assign a state literal.** Every change goes through `transition()`, which guards the
  illegal edges — a stray `retry` while already connected returns the state unchanged instead
  of restarting a healthy socket.
- **The bridge emit is inside `dispatch()`, not at the call sites.** Swift's cover comes down on
  the `connState` message and **never on a timer**; putting the emit anywhere a call site could
  forget it is how the two state machines drifted apart in the first place.
- **A new reason means a new `BlockedReason` value**, not a boolean beside the union. Each maps
  to exactly one screen in `App.tsx`'s `blocked` switch, and the compiler's exhaustiveness check
  is what forces the screen to exist.


## Server surface (`server.ts` is a re-export facade over `server-runtime.ts`)

Routes live in `http-handlers.ts`; WS upgrade admission (rate limit, credential, role) in `socket-admission.ts`.

| Route | Purpose |
|---|---|
| `GET /whoami` | unauthenticated discovery probe → `{app, version, hostname, port, tunnel?}` |
| `POST /pair` | 6-digit code → durable device credential (the PWA's only way in) |
| skin catalog / css / asset routes | `handleSkinCatalog` (the one route hitting the internet), `handleInstalledSkinCss`, `handleSkinAsset` |
| everything else | static from `resolvePublicDir()`, SPA fallback to `index.html` (prefs injected) |

- **Ports:** `17771` main HTTPS+WS, retries 5 consecutive ports on `EADDRINUSE`. `17871` is a
  separate plain-HTTP server serving ONLY `apple-touch-icon.png` — iOS Safari won't fetch
  touch-icons over a self-signed cert even when trusted.
- **One credential authorizes a WS upgrade:** the device credential (`?d=`, durable, from
  `/pair`, stored encrypted via Keychain). The old QR session token (`?t=`) is deleted on both
  sides — the QR now carries the pairing code (`?c=`), which only mints a credential via `/pair`.
  **Spend `?c=` before the first WS dial** (`spendUrlPairingCode` in `use-connection.ts`). A lobby
  scan that only loads the URL and never POSTs `/pair` is the bounce onto Let's connect. Scan
  lives on the native lobby, not on `PairDeviceForm`. `make why Q="lobby scan"`.
- **One active socket, enforced.** See gotcha 2 above.


## The admin env switcher persists in `$HOME`, not the repo

Settings → Environment (admin only) flips which Supabase project the **Mac app** talks to.
`CONFIG` resolves the project once at module eval and dozens of modules capture it at load, so
there is no in-place swap — the Mac writes the choice and relaunches itself.

- **The choice lives in `~/.mightymouse-env`** (`src/main/env-override.ts`, a plain
  `staging`/`prod` line). Outside the repo on purpose: it survives every build, `make gate`,
  `git checkout`, and reinstall. Nothing in `Makefile`/`package.json` needs to know about it.
  `env-bootstrap.ts` reads it into `MM_ENV_OVERRIDE` and **must stay the first import in
  `src/main/index.ts`** — the bundled main process preserves ES import order, and that ordering
  is the whole mechanism.
- **`make status` prints which env you're on** and warns in red when a dev build is pointed at
  live. Check it before believing a bug — an override you forgot is indistinguishable from a
  backend outage.
- **Always write the explicit value, never clear-when-it-matches-the-default.** A dev build
  defaults to staging, so "switch to prod" writing `null` resolved right back to staging: the
  switch silently did nothing and the empty staging auth store surfaced as a sign-in window.
  The file is the answer, not a diff against one.
- **Each env has its own data dir and its own auth.** The one-time migration copies the legacy
  root but **excludes `auth-session.json`** — a Supabase JWT is scoped to one project, so a
  prod token on staging looks present, fails every call, and reads as a blank sign-in window.
  Signing in once per env is correct.
- **In dev, `app.relaunch()` is WRONG and shipped as a bug.** It respawns Electron only; Vite
  (:5273) is a sibling process owned by `npm run dev`, so the app came back to blank windows and
  its own health check reporting "the Vite dev server stopped". `relaunchForEnvSwitch()` branches
  on `IS_DEV` and respawns the npm script detached — and the child must **poll our pid until we
  die** before starting, or it loses the bind on :5273, exits, and the OLD app carries on in the
  env you were already in (a switch that "restarts" and changes nothing).
- The phone reconnects on its stored device credential — **no QR re-scan**. `envSwitching` is
  sent ~250ms before the process exits so the banner says "Restarting your Mac app on …" instead
  of the generic disconnect copy.
- **A sign-in window after switching to prod is CORRECT, and diagnosing it wrongly cost a whole
  round.** Dev has only ever authed against staging, so exactly one session exists on the
  machine and it is a staging one. Prod prompts because there is no prod account — not because
  the switch lost anything. **No file copy can fix it**: a Supabase JWT is scoped to one project,
  so a staging token placed in prod's dir authenticates nothing and only converts an honest
  prompt into a session that looks present and fails every call. Before calling it a bug, run
  `find ~ -maxdepth 3 -name auth-session.json` and `make status` — if the only session is under
  the other env's dir, the app is working.
- **The visible window can be STALE — read `make status`, not the screenshot.** The prompt the user
  photographed said "Sign in to MightyMouse **Staging**" while the running process had booted as
  prod: a leftover window from the previous boot. `is active in background` in the dev log plus
  the `make status` env section are the process's real answer; a title bar is whatever was
  painted last.


## Prefs live in two places

- **Mac-side `PREFS`** (`PHONE_REMOTE_*` keys in `store/paths.ts`) — enabled, tunnel, layout,
  skin, color scheme, handedness, keys position, show cursor, sensitivity, stay-awake,
  clamshell, paired devices. Reach the phone via `injectLayoutPrefs` at first paint, then the
  `layoutPrefs` WS event. `setRenderMarkup` deliberately writes the *shared*
  `PREFS.setMightyRenderMarkup` so the Mac window and phone stay one switch.
- **Phone-local `localStorage`** (never round-tripped) — haptics, debug-layout, virtual
  keyboard + dock position, install-prompt dismissal, share-computer-audio, camera PiP,
  settings open-sections, and host-discovery state (last-known host, tunnel host, token,
  credential).

