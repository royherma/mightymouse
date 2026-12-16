# Phone Remote: Debugging, Harness, Tests & Gotchas

## Diagnosing on-device bugs

- **Read the stranded screen's COPY first — the two branches are unrelated bugs.**
  "Open this page in Safari once to trust your Mac's connection" = `cert` branch (discovery
  exhausted every candidate). "This session expired… scan the QR code again" = `token` branch
  (WS closed 4401). A whole session was spent fixing the cert path while the screenshot had
  been showing the token path the entire time.
- **`from: '127.0.0.1'` in a rejection log does NOT mean the phone never arrived** —
  `cloudflared` dials the local origin as `localhost`, so all tunnel traffic is loopback.
- **Turn on Settings → Debug layout colors and ask WHICH color fills the gap.** 🟢 lime
  `.proCard` (card reaches, a child is short) vs 🟠 orange `body` (the root can't reach) point
  at completely different fixes. `measureLayers()` prints real `win/vv/root/card/pad/ctl`
  heights. Two wrong diagnoses shipped here from reasoning about CSS values instead of asking
  for that one color.
- **Verified-correct bytes on disk + a wrong picture on the device = a cache between them.**
  Not a bad asset. No amount of re-measuring the file will show it. See the skin-id rule below.
- **`mightymouse.local` resolves only because `mdns.ts` publishes it** via `dns-sd -P` — it is
  NOT the Mac's own Bonjour name. If hostname discovery breaks, check
  `dscacheutil -q host -a name mightymouse.local` and look for `[phone-remote] advertising` in
  the dev log before touching discovery code.
- **The repeating iOS mic-permission prompt is a platform limitation, not a server bug.** The
  self-signed cert IS cached correctly now (`crypto.X509Certificate` + `checkIP()`). iOS
  Safari just re-prompts more aggressively on untrusted HTTPS. The user chose to leave it.
- **An installed iOS PWA has its OWN storage partition and launches with no query string.**
  Anything delivered via a URL param can never reach it — that's why `POST /pair` + a 6-digit
  code exists. Re-scanning the QR does not help; iOS Camera opens Safari, never the PWA.
- **Drag haptics are CLOSED — the gate is user activation, not a live touch.** Verified
  on-device 2026-07-26 (four probe rounds): a tick in `touchstart` is felt; a 5s timer with
  the hand OFF the glass ran, logged, and was never felt. So `touchmove` can't buzz because it
  gets no activation window, not because a finger is down — and the mic's ticks are not a
  counter-example, they ride a real gesture's window. Bursts are separately rate-limited (26
  ticks in one drag, none felt). Web Audio substitute is permanently rejected by the user. Only
  remaining path is a native WKWebView + `UIImpactFeedbackGenerator` bridge. Don't tune a
  delay; read first.
- **Probing anything invisible on-device needs an on-glass readout.** The Mac dev log proves a
  thing RAN, but only to whoever is at the keyboard — in the hand, "never fired" and "fired
  silently" are identical, which made a whole haptics round unreadable. Paint fires on the
  phone, then ask the user.


## A harness frame is a SCREENSHOT or it is not there

The connect harness renders the real React gates, so its frames are evidence. The native
iOS lobby is SwiftUI and cannot render there -- and the answer to that is a simulator
capture, **never a hand-drawn approximation of it**.

Four lobby frames shipped as HTML redrawn from the verbatim Swift strings, each captioned
"TRANSCRIBED, not a screenshot". The user rejected them on sight, twice. A drawing shares no
markup with the device, so it cannot show spacing, contrast or what is actually on screen
-- the only things a harness is consulted for. The caption does not rescue it. All three
details those drawings got wrong were things a capture could not have got wrong: the
LAN-denied button says **"Open Settings"**, not "Look again" (`AppModel.swift:670`); the
email card is on **all five** lobby states, not just first-run (`:687`); and the `left`
state ("Not connected", `:600`) was missing entirely.

- **Blocked because no build flag reaches the state? Add the flag.** The `#if` ladder at
  `AppModel.swift:41-52` is the pattern -- one `-D MM_UI_STATE_<X>` per state, then build
  the sim and capture. `uiStateOverride` is read at `:502`; an unmatched `-D` leaves it nil
  and runs live, so a stale flag silently screenshots the wrong screen (see `mm-screens`).
- **If a capture is genuinely impossible, leave the frame OUT** and name the missing states.
  An absent frame is honest; a drawn one reads as evidence and is not.


## Tests

`__tests__/`: cert-reuse (cached cert covering the LAN IP is reused, not regenerated) ·
clamshell (revert logic never leaves sleep permanently disabled) · pairing (codes single-use,
credentials survive restart, cleared only by revoke) · remote-skins (CSS sanitizer allowlist) ·
stay-awake (no orphaned powerSaveBlocker). Top level: `cloudflare-tunnel.test.ts`.
`react/`: chat-steps · quick-switch-target · skin-step · useDelayedFlag · useNotchPath ·
zoom-follow-lock.


## Loop

```
npm run build:phone-remote     # REQUIRED after any react/ edit
make restart                   # main-process changes (server.ts, ipc/phone-remote.ts)
make gate                      # typecheck + shellcheck, no tests (tests: make gate-full)
make why Q="<symptom>"         # search all 116 gotchas before debugging
make phone-log                 # why a phone couldn't connect — SURVIVES a restart
```

**`make phone-log` is the first stop for any "it wouldn't connect" report.** `devLog` is
`IS_DEV`-only and `/tmp/mightymouse-dev.log` is truncated by `make restart`, so the most common
report — "it failed, I restarted, now it works" — used to leave zero evidence of the failing
attempt. The journal (`~/MightyMouse/phone-remote-journal.json`, ring buffer, hashed device ids
only, written in packaged builds too) records connect/reject/evict/pair with a reason. Evictions
in that list mean the single-socket kick, not a network fault.

Hit a new gotcha here? Add it to this file in the same session. Cross-surface lessons still go
to; this file is for what only matters inside this directory.


## Local gotchas

- **`CONFIG.PHONE_REMOTE.PRO_LANDSCAPE_PAD_MIN_WIDTH` must be ≥ icon-row width + MARGIN**, or
  `useNotchPath`'s inset can carve past the pad's own edge (mic strip orphaned under cork). Only
  reproduces with screen-mirror on (drives the pad to its floor) — `useNotchPath.test.ts`'s
  frozen fixtures can't catch it; the regression test asserts the invariant directly.
- **`make restart` kills the WS but the iOS webview keeps painting its last snapshot** — looks
  connected while receiving nothing. Before judging any render, confirm the socket is live in the
  dev log; the phone doesn't auto-reconnect, leaving and returning to the screen does.
- **A pref-backed gate (e.g. `appRing`) is permanent — appending it next to genuinely transient
  gates (`chatOpen`, `settingsOpen`) silently changes the gate's whole character.** Before adding
  a flag to a mount/suppress gate, check whether it's a persistent Settings pref or a transient
  gesture/lifecycle flag. Resolve pref collisions by geometry or hit-test deferral, never by
  unmounting.
- **The way out of a full-screen gate is `TerminalBack` (`react/TerminalState.tsx`), never a
  button owned by `TouchpadLayout`**. The iPhone app's only "Back to chat" was
  `.remoteMenuBtn` inside the layout, so every screen `App.tsx` returns BEFORE the layout - the
  boot gate, "is using your Mac", "Asking your phone" - trapped the user in the remote with the
  chat unreachable. `TerminalBack` falls back to `nativeBridge.hideDeck()` when a screen passes
  no `onBack`, and `TerminalState` always renders it. A new gate that is not a `TerminalState`
  renders `<TerminalBack />` itself. Still native-only and not covered: `RemoteDeck`'s loading
  cover in `ios/MightyMouse/RemoteWebView.swift` sits over the page with no exit of its own.
- **`--surface1` is 90% white, so a sheet painted with it alone is see-through**.
  Over the trackpad the pad's own words ("DRAG · TAP · SCROLL") read straight through settings,
  share and History. There is no solid-surface token on the phone page; a sheet that covers the
  pad takes `background: linear-gradient(var(--surface1), var(--surface1)), linear-gradient(#fff, #fff)`
  (`.settingsPanel`, `.referralSheet`, `.historySheet` in `theme.css`).
- **`.pairForm :focus-visible` is the cursor on the glasses, and a text input ALWAYS matches
  `:focus-visible`**. A `.pairInput:focus` rule therefore never wins and the 3px ring
  must stay. The blur on the code digits came from that rule's `filter: drop-shadow`, removed for
  the input only by `.pairForm .pairInput:focus-visible { filter: none }`.
- **A screen-map picture is a recipe that clicks by text or `aria-label`** (2026-10-03,
  `tools/screen-map/phone-remote.json`). Rename a button and its recipe times out, so change both
  in one commit. A picture taken right after a tap catches the button mid colour change - add a
  `["wait", ms]` step. The share sheet (`z-index: 1100`) opens UNDER the AI home (`.ai`, 1300), so
  its recipe starts from the trackpad, not from chat.
- **The `ai.local` test page is not the app's page**. It needs its own
  `import './ai/phone-kit.css'` or every shared button renders unstyled; an ask fixture with a
  fixed `createdAt` reads "Timed out", so fixtures use `Date.now() - n`; `--safe-top` is 0 there,
  so a sheet's height cap has to be a share of the phone box. Judge a look finding only after the
  page loads the same styles the app does.
- **Check a reworded reconnect-bar line at try 4, where it is longest**. The map's
  picture shows try 2 ("Reconnecting to your Mac…"), which always fits; the reach note that
  appears after `REACH_NOTE_AFTER_ATTEMPT` was cut at "on the sam…" until `.reconnectBannerText`
  was allowed to wrap. No test page reaches try 4 - mount the real `ReconnectBanner` with
  `attempt={4}` in `connect-harness.local.html` to see it.
- **Measure the Mac screen's top row at 375 wide, not on the map picture**. The map
  shoots at 390, where Stop viewing, Keys and Click / Zoom fit; on a 375-wide iPhone Keys ran 8px
  under the Click / Zoom pill. `.aiScreenBack` and `.aiScreenModes button` tighten under
  `@media (max-width: 389px)` in `ai/ai.css`. A new top-row control gets its `getBoundingClientRect`
  read at 375 before it ships.

- **Anything floating over the full-screen share must clear `.ai` (z 1300), not the cluster tiers.**
  `ScreenView` renders inside a `.ai` wrapper at `--z-sheet-popover`, so an 800-tier modal opens but
  paints underneath (Apps list, 43170e5f9). For "it opened but I can't see it" on device, send
  `elementFromPoint` + the ancestor `position/z-index` chain over `debugLog` and grep
  `/tmp/mightymouse-dev.log` - one tap gives the answer.

- **Back on the AI screens is a stack in `ai/AiRoot.tsx`: open with `goTo`, leave with `goBack`,
  reset with `goHome` - never `setRoute({ name: 'home' })`**. `goTo` saves the screen
  AND the open sheet, so Back from an agent opened out of "Answered today" returns to that sheet.
  `AiHome` unmounts while a conversation is open, so its search text, "Show more" count and scroll
  live in `AiRoot` (`recallHome` / `rememberHome`) and reset only when the AI screen closes. The
  chat effect depends on `hasThread`, not `chat.thread`: every reply replaces the thread object,
  and depending on it reopened the chat you had just left.

- **A session's `label` is not stable - find an open conversation by `sessionId` too**.
  A new session registers as `ShowAndTell/dev - c3d3497d`, then its shim reconnects with the name
  Claude gave it and the label becomes `ShowAndTell/dev - Phone remote conversation navigation`.
  The `code` route held only the label, so ~20s after a phone start the conversation lost its row
  and the screen fell back to the list. The route carries `sessionId` (`ai/AiRoot.tsx`).

