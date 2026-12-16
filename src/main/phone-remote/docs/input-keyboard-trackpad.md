# Phone Remote: Trackpad, Keyboard, Commands & Layout

## A trackpad effect keys on the NODE — gates unmount the pad

`bootGate`, the stranded guard and the pairing form all `return` before `TouchpadLayout`. An
effect doing `trackpadRef.current` + `if (!el) return` keyed on `[send, layout]` therefore
attached to nothing on first render and never re-ran when the deck mounted — the pad held **zero
listeners for the whole session** (`6ef1e72d`). Buttons bind via React props, so they kept
working, which made it read as a pad-specific CSS bug and cost four wrong fixes.

Key any pad/mic listener effect on the **node** (state set from the ref), never on `layout` or
another proxy. `useNotchPath` still needs a real `RefObject`, so keep both. "That gate isn't on
screen anymore" never clears it — what matters is the mount tree when the effect ran.

**The mic had the identical bug and this rule did not stop it** (`290e45d2`, three months later).
Its deps were `[layout, deckMode, splitConcept]` — all real, all wrong, because each names which
mics *should* exist and none names which *do*. A PWA reconnecting into a running app runs the
effect behind `bootGate`, binds zero buttons, and stays dead all session: press the mic, nothing
happens, no error. The `n=0` breadcrumb it logs can't reach you either — `remoteLog` is `send()`,
which silently drops on a socket that isn't OPEN yet. Note the mic can't copy the trackpad's
single ref: `mirror` mounts two, so `mic-nodes.ts` carries list identity instead.
**A dep list that reads as "everything that changes this" is the smell** — check each entry is a
node, not a description of one.


## Keyboard state is ONE enum — never add a second flag beside it

`KeyboardMode = 'none' | 'native' | 'virtual'` in `keyboard-state.ts` is the whole answer to
"which keyboard is up". It replaced two booleans plus a sticky pref with three writers, which
between them made "both keyboards open" and "half-switched" reachable states.

- **A momentary control must never write a durable pref.** The swap button did, so a one-off
  "show me the other board" silently rewrote the Settings default, and the Keyboard pill days
  later opened a board the user never chose. On device that is indistinguishable from the app
  switching keyboards by itself — which is exactly how it was reported. `virtual-keyboard-pref.ts`
  now has ONE writer (the Settings switch); swaps move session state only.
- **`focus()` on iOS can silently no-op, and that is the phantom-switch bug.** iOS honours a
  programmatic focus only inside the user-gesture window; outside it there is no throw, no
  return value, just no keyboard. The old code logged the failure and carried on into a state
  with no board at all, and the pending focus resolved on the user's NEXT tap anywhere.
  `resolveSwitchToNative` stays on the board that IS on screen instead. Corollary: **every
  control that raises a keyboard fires on `pointerdown`, never `click`** — `click` lands ~300ms
  after the touch ends, routinely outside the window. Two swap buttons and both layouts'
  Keyboard pills were each fixed for this separately; check any new one.
- **The hidden `.keyboardInput` is a LEVER, not a buffer.** It is visually hidden but has real
  layout, because that is the only way iOS Safari raises its keyboard for it — so focusing it
  *is* summoning the native board, whoever does the focusing. A closing dropdown restores focus
  to the nearest focusable node, which is that input; on the virtual keyboard that swapped the
  board on every dropdown tap. It is `disabled` in virtual mode, because guarding only the
  `focus()` calls *we* own does not stop the platform. Two fixes failed that way first.
- **A handler fired inside your own `focus()` reads the PRE-`setState` value.** `onFocus` runs
  synchronously, so `keyboardModeRef` still holds the old mode and a mode-based guard there will
  reject the app's own deliberate focus — that broke the swap button outright. `applyKeyboardMode`
  claims its focus with `intentionalFocusRef`. Same class: React will not flush `disabled` until
  the callback returns, so it is cleared imperatively (`el.disabled = false`) or the `focus()`
  silently no-ops.
- **Five consecutive commits guarding one boolean means the boolean is wrong.** That was the
  tell here. Prefer making an illegal state unspellable over adding a sixth guard. Standing debt:
  three mechanisms now answer "honor this focus?" (the attribute, the ref, `mode === 'native'` on
  two callsites). The real fix is rendering the input only in `native` mode.


## The keyboard bar is rendered TWICE — wire both, or one silently breaks

`AppContextBar` (the app chip + group/item dropdowns) has two hosts:
`KeyboardAccessoryBar` (over iOS's native keyboard) and `VirtualKeyboard`'s header row.
Same component, two independent call sites — the shape this directory's pairing bug already
came from once.

- **Every control preventDefaults on `pointerdown`.** A `click` needs the touch to END, and
  ending a touch on a non-input blurs the hidden `<input>`, which collapses the keyboard and
  the bar out from under the finger before the handler runs.
- **`onSheetOpenChange` is REQUIRED on both hosts** (a host with nothing to do passes
  `() => {}`). It sets `browserSheetOpenRef`, which `submitKeyboardText` reads to tell "a
  dropdown stole focus" apart from "the user dismissed the keyboard". Without it the blur
  handler tears the keyboard down mid-tap. It shipped **optional**, `VirtualKeyboard` omitted
  it, and the bug appeared on the virtual keyboard ONLY while the accessory strip was fine —
  which reads like a CSS/z-index problem and is not. It is a required prop now so the
  compiler catches the third host.
- **The hosts now share ONE mount rule** (`barHostVisible(mode, host)`) — a host is mounted iff
  its own keyboard is the one on screen. What follows is why that rule exists; the divergence
  it describes is fixed, but the shape recurs the moment someone adds a host-local gate.
- **The hosts USED TO unmount on different rules, and only one could kill an open sheet.**
  `browserSheetOpenRef` keeps the *keyboard* alive; it says nothing about whether the *host*
  stays mounted, and the sheet renders inside the host. `KeyboardAccessoryBar` gates on
  `open` (the hidden input's focus) plus a live visualViewport measurement — a dropdown tap
  blurs the input and starts collapsing the keyboard, so both went false and took the sheet
  down mid-tap. `VirtualKeyboard`'s header has no focus gate, so it was fine. Reported shape,
  twice: "works on our keyboard, not the native one." The strip now freezes its last measured
  `top` while a sheet is up; `accessoryBarVisible()` is the one named rule and
  `accessory-bar-visible.test.ts` locks it.
- Adding a control to the bar? Check it in BOTH hosts. Green typecheck proves neither.
  A bar fix that only reproduces on ONE keyboard is a host-lifecycle bug, not a CSS bug —
  compare the two mount gates before touching the shared component.


## Adding a phone→Mac command — the 3-file lockstep

Same discipline as the main app's IPC lockstep. Traced from `appSwitchActivate` / `pressKey`:

| # | File | What you add |
|---|---|---|
| 1 | `src/shared/phone-remote-protocol.ts` | the variant, ONCE, on the `PhoneRemoteMessage` union |
| 2 | `react/hooks/use-*.ts` | the `send({...})` call site in the gesture/UI hook (e.g. `activateApp` in `use-keyboard.ts`) |
| 3 | `src/main/ipc/phone-remote-dispatch.ts` | an entry in `PHONE_MESSAGE_HANDLERS` — its handler does the permission check, runtime validation, domain call |

There is no step for "copy it to the other side" — that step is what kept breaking (see gotcha 3).
Miss step 3 now and the exhaustiveness check fails the build instead of the phone.

Pushing a result back adds a `PhoneRemoteEvent` variant in the same shared file, plus the
client's `onmessage` switch. New key/modifier vocabulary goes in
`src/shared/phone-remote-keys.ts`, with `isPhoneRemoteKeyName`/`isPhoneRemoteModifier` guards
that step 3 must call before anything off the wire reaches `typeText`.

**Never trust a wire string.** Everything arriving over WS is attacker-controllable once the
tunnel is on. Validate at step 4, not in the React app.


## Send the resolved identity, never an index

When one side has already resolved a user-visible choice, transmit the **thing's id**, not the
inputs to re-resolve it. The phone sends `appSwitchActivate {bundleId}` — the exact app it
highlighted — and the Mac just calls `activateApp(bundleId)`.

This bug came back **three times** as "what I picked isn't what switched." Every time the
cause was two derivations of one decision: phone highlights a tile, sends a *number*, Mac
re-derives which app that number means against its own list read at a different moment. They
disagree because `listSwitchableApps()` orders by CGWindowList z-order, which does not reorder
after an activate. `quickSwitchTargetIndex()` in `TouchpadControls.tsx` is now the ONE place a
target resolves; `quick-switch-target.test.ts` locks it.


## Layout & CSS rules

- **ONE layout.** `TouchpadLayout` is the only structural layout. Skins render inside it via
  a `data-skin` attribute — never add a structural branch for a skin. (The old `classic`
  layout was removed 2026-08-18; it had had no UI control for weeks.)
- **Orientation is JS-tracked, not a media query.** `isLandscape` state + `data-orient`
  attribute; every landscape rule is scoped `.proRoot[data-orient='landscape']`. Pane-sizing
  math must invert in lockstep with the CSS, and JS/CSS disagree at the breakpoint edge. Don't
  introduce a bare `@media (orientation: landscape)` override.
- **A hook that MEASURES must take orientation as a dep, even if it never reads it.** Rotation
  is not observable from the other inputs: portrait collapses `keysPosition` to `'bottom'`, so
  rotating a bottom-keys deck changes not one value a deps array watches. `useNotchPath` never
  re-ran and kept the previous orientation's carve forever — portrait survived only because a
  704-wide path on a 363-wide pad carves *outside* the box, while landscape put a 704 path on a
  704 pad and clipped the entire trackpad away. Reported as "no trackpad in landscape" in BOTH
  split concepts, which reads as split geometry and is a dependency list. `isLandscape` is now
  passed for the deps alone. **Neither a geometry test nor the deck viewer can catch this** —
  the harness resizes an iframe (one synchronous resize against fresh values); iOS fires a burst
  against stale `innerWidth`. Only an on-device readout shows it.
- **`.proRoot` is a SHORT box — children must NOT subtract `env(safe-area-inset-bottom)` again.**
  `position: fixed; top:0; bottom:0` resolves to the *visible viewport* (793px on an 852px
  screen), so its bottom edge already IS the safe-area top. A child at
  `bottom: env(safe-area-inset-bottom)` double-counts ~34px and floats ~59px high. Children
  anchor to `--pro-safe-bottom`, defined once on `.proRoot`.
- **A surface that can be open WITH A KEYBOARD must size against `useFreeViewport`, not `vh`.**
  Only two can: the app-switcher grid and the chat sheet (everything else either has no text
  input or dismisses the keyboard first — settings' inputs are all range/checkbox). A native
  keyboard shrinks the VISUAL viewport only, so `vh`/`dvh`/`50%` are all blind to it: the chat
  sheet's `72vh` put its composer ~200px behind the keys, and the switcher centered in a band
  whose top was never inset by the notch, so a full-height list grew up under the status bar.
  The margin is PER EDGE — subtract it twice when capping a centered modal's height, or the
  centering pushes it straight through whichever edge it was only subtracted from once.
  `computeFreeBand` is the pure geometry and `useFreeViewport.test.ts` locks it.
- **`@property { syntax: '<bg-size>' }` and `'<position>'` are INVALID** — not on the closed
  list, so the registration is silently dropped and `var()` falls back to the CSS initial
  value (`auto`). Use `syntax: '*'`. Four consecutive "fixes" were each judged on a render
  that used none of them.
- **On an image skin, a box-shadow is always a RECTANGLE.** `[data-img]` sets
  `border-radius: 0` (the sculpt's rounding would pie-cut a square asset), so every shadow on
  those eight buttons traces the square border box no matter how round the picture looks. The
  mic's recording glow shipped as a square halo twice this way. Use a `drop-shadow()` filter,
  which follows the asset's alpha. Same trap for the `background:` shorthand — it clears
  `background-image` and leaves a flat colored plate where the picture was.
- **Never judge a CSS mode from a screenshot without reading the computed value first**
  (`getComputedStyle(el, '::before').backgroundSize`). If it says `auto` while your rule says
  otherwise, the registration is dead.
- **A surface that hides by fading `opacity` is STILL A TAP TARGET.** The transcript toast
  hides on `opacity: 0` and keeps its full box; `toastHistoryId` (which drives `tappable`) is
  deliberately never cleared on auto-hide, so it stays true for the rest of the session. With
  `pointer-events: auto` keyed on `.toast.tappable` alone, the first dictation parked an
  INVISIBLE tap target over the trackpad at `bottom: 140px` / `z-index: 30` — and every tap
  landing in that strip opened History. Reported as "everything I press shows the history",
  which reads like a routing bug and isn't. Any `pointer-events: auto` must be gated on the
  same class that makes the thing visible (`.show`), and the handlers gated too
  (`toastIsLive()`) so neither layer alone resurrects it. `visibility`/`display` self-enforce
  this; `opacity` never does.
- **A centre-point `elementFromPoint` hit check passes a target whose top half is dead.** Walk
  the full box every 4px at left/centre/right, and check BOTH `data-hand` values — the control
  cluster mirrors with handedness, so a corner that's clear right-handed can sit on the mic
  button left-handed.
- **Reversing an icon row? Set `--pro-seam-flip` in the SAME rule as `flex-direction`.** The
  mic carries the one gap separating it from the nav block (a row-level `gap` floats all four
  buttons apart instead — the user on-device), and the mic is the row's first DOM child, so under
  `row-reverse` the seam has to move to its inline-start. One shared rule in `theme.css` reads
  the flag; skins supply only the SIZE (`--pro-mic-seam`). Three ways this went wrong, all
  measured: the flip was hand-rolled 4× and two copies were scoped `[data-img-skin]`, which
  **sculpt skins like proII don't have** — dead code on the default skin. Declaring
  `--pro-seam-flip: 0` on the mic itself SHADOWS the inherited value so the flip never
  arrives (the default belongs in the `var()` fallback). And inheriting it from `.proRoot`
  breaks in split mode, where the corner rules reset `flex-direction: row` but cannot cancel
  an inherited custom property — the unreversed primary row kept the flip and welded the mic
  to the switcher. **CSS cannot select on a custom property's value** (`[style*=…]` is inline
  styles only), hence the `calc()` that multiplies one margin to zero.

`docs/phone-remote-landscape-checklist.md` has the per-component landscape status table.
Read it before touching layout CSS.


## Skins

`react/SKINS.md` is the authoring guide — read it before writing one. Two things not to lose:

- **Remote is the default path.** Append to `SKINS` in
  `supabase/functions/phone-remote-skins/index.ts` + deploy. No app files, no release, no user
  update. CSS is sanitised on the way in: only `--pro-*` custom properties and declared
  `url()`s survive; ordinary CSS properties are silently dropped by design.
- **Reinstalling under the SAME id serves the phone stale assets.** The skin's CSS references
  `/_skin-assets/<id>/…`, and mobile Safari holds images across reloads. Bump to a fresh id to
  verify a re-extract — the id is free and is the only cache-bust covering asset URLs, the
  manifest, and the `data-skin` selector at once.
- **`~/MightyMouse/skins/<id>/` and `work/mm-phone-skin-experiment/runs/<id>/` drift apart**
  the moment you re-extract without reinstalling, and hold same-named files at different
  dimensions. Print the size alongside any pixel claim.


## Design rules that apply here

`DESIGN.md` is the flow rulebook; three of its rules are phone-remote-specific:

- **The QR is the only pairing surface** — no visible URL to hand-type. Any new pairing/handoff
  flow defaults to QR-or-equivalent-opaque-transport.
- **Pairing is 4 steps, and that's the ceiling:** Settings toggle ON → scan QR → tap through
  the cert warning once → done. A new feature adding a step needs a stated reason in its design.
- **The pairing UI is ONE component — `renderer/src/components/PairingPanel.tsx`.** The
  Settings card and `PhoneRemoteQrApp.tsx` were independent rebuilds of it until 2026-08-01, so
  a fix in one never reached the other (that is how two different QR codes once shared a
  screen). Both now render `PairingPanel` and own only their chrome + IPC. A surface that needs
  it different takes a prop; a third copy is the bug coming back.
- **No agent faces on the phone — show the project's icon.** `AgentFace` (the hashed
  shape-and-colour blob from `@shared/agent-face-view`) is deprecated here: it reads as a blurry
  placeholder, not something the user recognises. Any sender or session mark renders
  `ProjectMark` (`react/SessionDetail.tsx`) with the session's `project`; a sender with no live
  session gets the plain `ProjectMark`, never a face. Never import `agent-face-view` in shipped `react/` code.

