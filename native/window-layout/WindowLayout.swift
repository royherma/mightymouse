// WindowLayout.swift — position + resize other apps' windows by bundle id, for
// Phone Remote's window-layout sheet (long-press an app tile → Left / Right /
// Left & Right / Quarters / …).
//
// Consumer: src/main/macos/window-layout.ts, which owns the geometry (it reads
// the screen's visibleFrame and the user's tiled-margins pref) and hands this
// binary already-computed frames. This tool does no layout math of its own —
// it is the AX write head, nothing more.
//
// Why a separate binary, same Pattern B as activate-app/app-switcher-list: no
// Electron API surfaces the Accessibility API, and a one-shot swiftc binary is
// the lightest bridge. Distinct from activate-app because that is a plain
// NSRunningApplication call needing no permission, while this needs AX trust.
//
// PERMISSION: this is the first helper here that requires Accessibility. It is
// a DIFFERENT grant from Screen Recording (which app-switcher-list explicitly
// notes it does not need). Untrusted, every AX call fails with -25211 and the
// user sees windows simply not move, so the trust check happens up front and
// reports `ax-untrusted` rather than letting each op fail opaquely.
//
// WHY NOT the Window menu (Move & Resize ▸ Arrange): macOS 26 has those items,
// but driving them means menu-bar scripting against the frontmost app — the
// same synthesized-UI approach that quick-switch.ts abandoned after three
// rounds of timing tuning. Setting kAXPosition/kAXSize is a direct write that
// needs no activation, so a background app tiles without ever coming forward.
//
// Usage:  window-layout '<json>'
//   in:   { "ops": [ { "bundleId": "com.google.Chrome",
//                      "frame": { "x": 0, "y": 34, "w": 864, "h": 1006 } } ] }
//   out:  one JSON line:
//         { "ok": true,
//           "applied": [ { "bundleId": "…", "before": {x,y,w,h} } ],
//           "failed":  [ { "bundleId": "…", "error": "no-windows" } ] }
//
// `before` is the window's rect prior to the move — window-layout.ts stashes it
// so the sheet's Restore button can put things back. Pass "frame": null to READ
// that rect without moving anything.
//
// Never throws and never crashes: every failure path still prints one JSON
// line, because a failed layout must not take down the phone-remote session.
// Partial success is normal and expected — tiling two apps where one has no
// open windows applies the other and reports the miss.

import AppKit
import CoreGraphics
import Foundation
import QuartzCore
import ScreenCaptureKit

@_silgen_name("_AXUIElementGetWindow")
func _AXUIElementGetWindow(_ element: AXUIElement, _ windowID: UnsafeMutablePointer<CGWindowID>) -> AXError

// MARK: - Wire types

struct Frame: Codable {
  let x: Double
  let y: Double
  let w: Double
  let h: Double
}

/// One app to act on. A nil `frame` is a READ: report where the window is now
/// and move nothing. window-layout.ts probes that way to learn which display an
/// app is on before it computes any geometry — it cannot ask AX directly, and
/// guessing the primary display would fling a window off its own monitor.
struct Op: Codable {
  let bundleId: String
  let frame: Frame?
}

struct SwapScreensRequest: Codable {
  let mode: String
  let animate: Bool?
}

struct Request: Codable {
  let ops: [Op]?
  let swapScreens: SwapScreensRequest?
}

struct Applied: Codable {
  let bundleId: String
  let before: Frame
}

struct Failure: Codable {
  let bundleId: String
  let error: String
}

struct Response: Codable {
  let ok: Bool
  var applied: [Applied] = []
  var failed: [Failure] = []
  var error: String? = nil
}

/// Print one JSON line and exit. The ONLY way this program terminates, so
/// there is no path where the caller gets an empty stdout to parse.
func emit(_ response: Response) -> Never {
  let encoder = JSONEncoder()
  if let data = try? encoder.encode(response), let line = String(data: data, encoding: .utf8) {
    print(line)
  } else {
    // Encoding our own small struct cannot realistically fail, but a silent
    // exit here would be indistinguishable from a crash to the TS side.
    print("{\"ok\":false,\"applied\":[],\"failed\":[],\"error\":\"encode-failed\"}")
  }
  exit(0)
}

// MARK: - AX helpers

/// Read a window's current position + size as one rect.
///
/// Returns nil only if the window element refuses both attributes, which in
/// practice means it was destroyed between listing and reading it.
func readFrame(_ window: AXUIElement) -> Frame? {
  var positionRef: CFTypeRef?
  var sizeRef: CFTypeRef?
  guard
    AXUIElementCopyAttributeValue(window, kAXPositionAttribute as CFString, &positionRef) == .success,
    AXUIElementCopyAttributeValue(window, kAXSizeAttribute as CFString, &sizeRef) == .success
  else { return nil }

  var point = CGPoint.zero
  var size = CGSize.zero
  AXValueGetValue(positionRef as! AXValue, .cgPoint, &point)
  AXValueGetValue(sizeRef as! AXValue, .cgSize, &size)
  return Frame(x: Double(point.x), y: Double(point.y), w: Double(size.width), h: Double(size.height))
}

/// Whether a window is minimized to the Dock. Tiling one of these would move a
/// window nobody can see and read as "the button did nothing".
func isMinimized(_ window: AXUIElement) -> Bool {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(window, kAXMinimizedAttribute as CFString, &value) == .success
  else { return false }
  return (value as? Bool) ?? false
}

/// Pick the window a user means by "this app".
///
/// kAXMainWindow, NOT windows[0]. Probed 2026-08-16 against four real apps:
/// Chrome (3 windows) and Xcode agreed, but cmux's windows[0] is a helper panel
/// titled "Item-0" while its real window sits at index 1 — so an index-based
/// pick tiles something invisible. kAXMainWindow and kAXFocusedWindow agreed on
/// every app that had any window, so main alone is enough.
///
/// Falls back to the first non-minimized window when an app publishes no main
/// window (some apps only set it once activated). Returns nil when the app has
/// no usable window at all — Safari with every window closed answers -25212
/// (kAXErrorNoValue) here, which is a legitimate skip, not an error to retry.
func targetWindow(of application: AXUIElement) -> AXUIElement? {
  var mainRef: CFTypeRef?
  if AXUIElementCopyAttributeValue(application, kAXMainWindowAttribute as CFString, &mainRef) == .success,
    let main = mainRef
  {
    let window = main as! AXUIElement
    if !isMinimized(window) { return window }
  }

  var windowsRef: CFTypeRef?
  guard
    AXUIElementCopyAttributeValue(application, kAXWindowsAttribute as CFString, &windowsRef) == .success,
    let windows = windowsRef as? [AXUIElement]
  else { return nil }

  return windows.first { !isMinimized($0) }
}

/// Move + resize one window.
///
/// POSITION FIRST, then size: a window still sitting at its old origin can have
/// a size request clamped against the screen edge it currently overlaps.
/// Verified at a real edge (x=0) 2026-08-16 — both writes returned success.
///
/// The caller must NOT compare the resulting frame to the requested one. Apps
/// clamp to their own minimum/increment sizing: Finder took 1005px for a
/// requested 1006. Re-issuing a "corrective" resize on that mismatch is an
/// infinite fight with the app, so this deliberately reports success on the
/// write succeeding, not on the geometry matching.
func apply(_ frame: Frame, to window: AXUIElement, application: AXUIElement? = nil, raise: Bool = false) -> Bool {
  let enhancedAttr = "AXEnhancedUserInterface" as CFString
  var hadEnhanced = false
  if let app = application {
    var enhancedVal: CFTypeRef?
    hadEnhanced =
      (AXUIElementCopyAttributeValue(app, enhancedAttr, &enhancedVal) == .success)
      && ((enhancedVal as? Bool) == true)
    if hadEnhanced {
      AXUIElementSetAttributeValue(app, enhancedAttr, kCFBooleanFalse)
    }
  }

  var point = CGPoint(x: frame.x, y: frame.y)
  var size = CGSize(width: frame.w, height: frame.h)
  guard
    let positionValue = AXValueCreate(.cgPoint, &point),
    let sizeValue = AXValueCreate(.cgSize, &size)
  else {
    if hadEnhanced, let app = application {
      AXUIElementSetAttributeValue(app, enhancedAttr, kCFBooleanTrue)
    }
    return false
  }

  let positionErr = AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, positionValue)
  let sizeErr = AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, sizeValue)
  if application != nil {
    AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, positionValue)
    AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, sizeValue)
  }
  if raise {
    AXUIElementPerformAction(window, kAXRaiseAction as CFString)
  }
  if hadEnhanced, let app = application {
    AXUIElementSetAttributeValue(app, enhancedAttr, kCFBooleanTrue)
  }
  return positionErr == .success && sizeErr == .success
}

struct ScreenWindowEntry {
  let windowID: CGWindowID
  let pid: pid_t
  let bundleId: String
  let bounds: CGRect
  let screenIndex: Int
}

func axRect(from cocoaRect: CGRect, primaryHeight: CGFloat) -> CGRect {
  CGRect(
    x: cocoaRect.origin.x,
    y: primaryHeight - (cocoaRect.origin.y + cocoaRect.size.height),
    width: cocoaRect.size.width,
    height: cocoaRect.size.height
  )
}

func findAXWindow(for entry: ScreenWindowEntry, application: AXUIElement) -> AXUIElement? {
  var value: CFTypeRef?
  guard
    AXUIElementCopyAttributeValue(application, kAXWindowsAttribute as CFString, &value) == .success,
    let axWindows = value as? [AXUIElement]
  else { return nil }

  for win in axWindows {
    var wid: CGWindowID = 0
    if _AXUIElementGetWindow(win, &wid) == .success && wid == entry.windowID {
      return win
    }
  }

  for win in axWindows {
    if let f = readFrame(win) {
      if abs(f.x - Double(entry.bounds.origin.x)) <= 6
        && abs(f.y - Double(entry.bounds.origin.y)) <= 6
        && abs(f.w - Double(entry.bounds.width)) <= 6
        && abs(f.h - Double(entry.bounds.height)) <= 6
      {
        return win
      }
    }
  }
  return nil
}

func computeSwappedFrame(bounds: CGRect, from src: CGRect, to dst: CGRect) -> Frame {
  let widthRatio = bounds.width / max(src.width, 1)
  let heightRatio = bounds.height / max(src.height, 1)

  if widthRatio >= 0.90 && heightRatio >= 0.90 {
    return Frame(
      x: Double(dst.origin.x),
      y: Double(dst.origin.y),
      w: Double(dst.width),
      h: Double(dst.height)
    )
  }

  let relX = (bounds.origin.x - src.origin.x) / max(src.width, 1)
  let relY = (bounds.origin.y - src.origin.y) / max(src.height, 1)
  let newW = min(max(widthRatio * dst.width, 200), dst.width)
  let newH = min(max(heightRatio * dst.height, 150), dst.height)
  let newX = min(max(dst.origin.x + relX * dst.width, dst.origin.x), dst.maxX - newW)
  let newY = min(max(dst.origin.y + relY * dst.height, dst.origin.y), dst.maxY - newH)
  return Frame(x: Double(round(newX)), y: Double(round(newY)), w: Double(round(newW)), h: Double(round(newH)))
}

func setPosition(_ point: CGPoint, on window: AXUIElement) -> Bool {
  var p = point
  guard let val = AXValueCreate(.cgPoint, &p) else { return false }
  return AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, val) == .success
}

func setSize(_ size: CGSize, on window: AXUIElement) -> Bool {
  var s = size
  guard let val = AXValueCreate(.cgSize, &s) else { return false }
  return AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, val) == .success
}

func disableEnhancedUI(_ app: AXUIElement) -> Bool {
  let attr = "AXEnhancedUserInterface" as CFString
  var val: CFTypeRef?
  let had =
    (AXUIElementCopyAttributeValue(app, attr, &val) == .success)
    && ((val as? Bool) == true)
  if had {
    AXUIElementSetAttributeValue(app, attr, kCFBooleanFalse)
  }
  return had
}

func restoreEnhancedUI(_ app: AXUIElement, wasEnabled: Bool) {
  if wasEnabled {
    AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
  }
}

@available(macOS 14.0, *)
func captureDisplays(_ screens: [NSScreen]) -> [CGImage?] {
  let ids = screens.map {
    ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID) ?? 0
  }
  let sem = DispatchSemaphore(value: 0)
  var results: [CGImage?] = Array(repeating: nil, count: screens.count)

  Task.detached {
    defer { sem.signal() }
    guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    else { return }
    let byId = Dictionary(uniqueKeysWithValues: content.displays.map { ($0.displayID, $0) })
    await withTaskGroup(of: (Int, CGImage?).self) { group in
      for (idx, did) in ids.enumerated() {
        guard let d = byId[did] else { continue }
        group.addTask {
          let cfg = SCStreamConfiguration()
          cfg.width = d.width
          cfg.height = d.height
          cfg.showsCursor = false
          let filter = SCContentFilter(display: d, excludingWindows: [])
          let img = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
          return (idx, img)
        }
      }
      for await (idx, img) in group {
        results[idx] = img
      }
    }
  }
  _ = sem.wait(timeout: .now() + 0.8)
  return results
}

func cropToVisible(_ image: CGImage, screen: NSScreen) -> CGImage {
  let sx = CGFloat(image.width) / max(screen.frame.width, 1)
  let sy = CGFloat(image.height) / max(screen.frame.height, 1)
  let left = (screen.visibleFrame.minX - screen.frame.minX) * sx
  let top = (screen.frame.maxY - screen.visibleFrame.maxY) * sy
  let rect = CGRect(
    x: round(left),
    y: round(top),
    width: round(screen.visibleFrame.width * sx),
    height: round(screen.visibleFrame.height * sy)
  )
  return image.cropping(to: rect) ?? image
}

func makeOverlayWindow(screen: NSScreen, outImage: CGImage, inImage: CGImage, slideSign: CGFloat) -> (NSWindow, CALayer, CALayer) {
  let vf = screen.visibleFrame
  let win = NSWindow(
    contentRect: vf,
    styleMask: [.borderless],
    backing: .buffered,
    defer: false
  )
  win.level = .screenSaver
  win.isOpaque = true
  win.backgroundColor = NSColor(white: 0.05, alpha: 1.0)
  win.ignoresMouseEvents = true
  win.hasShadow = false
  win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]

  let root = NSView(frame: CGRect(origin: .zero, size: vf.size))
  root.wantsLayer = true
  root.layer?.backgroundColor = NSColor(white: 0.05, alpha: 1.0).cgColor
  root.layer?.masksToBounds = true
  win.contentView = root

  let bounds = root.bounds
  let outLayer = CALayer()
  outLayer.frame = bounds
  outLayer.contents = outImage
  outLayer.contentsGravity = .resize
  outLayer.masksToBounds = true
  outLayer.cornerRadius = 10

  let inLayer = CALayer()
  inLayer.frame = bounds
  inLayer.contents = inImage
  inLayer.contentsGravity = .resize
  inLayer.masksToBounds = true
  inLayer.cornerRadius = 10
  inLayer.transform = CATransform3DConcat(
    CATransform3DMakeScale(0.95, 0.95, 1),
    CATransform3DMakeTranslation(slideSign * bounds.width, 0, 0)
  )
  inLayer.opacity = 0.85

  root.layer?.addSublayer(outLayer)
  root.layer?.addSublayer(inLayer)
  return (win, outLayer, inLayer)
}

func animateTransform(
  _ layer: CALayer,
  from: CATransform3D,
  to: CATransform3D,
  duration: CFTimeInterval,
  timing: CAMediaTimingFunction
) {
  let anim = CABasicAnimation(keyPath: "transform")
  anim.fromValue = NSValue(caTransform3D: from)
  anim.toValue = NSValue(caTransform3D: to)
  anim.duration = duration
  anim.timingFunction = timing
  layer.transform = to
  layer.add(anim, forKey: "swapTransform")
}

func animateOpacity(
  _ layer: CALayer,
  from: Float,
  to: Float,
  duration: CFTimeInterval,
  timing: CAMediaTimingFunction
) {
  let anim = CABasicAnimation(keyPath: "opacity")
  anim.fromValue = from
  anim.toValue = to
  anim.duration = duration
  anim.timingFunction = timing
  layer.opacity = to
  layer.add(anim, forKey: "swapOpacity")
}

func runSwapScreens(allWindows: Bool, animate: Bool) -> Response {
  let screens = NSScreen.screens
  guard screens.count >= 2, let primary = screens.first else {
    return Response(ok: false, error: "needs-two-screens")
  }

  let primaryHeight = primary.frame.height
  let metrics = screens.map {
    (
      full: axRect(from: $0.frame, primaryHeight: primaryHeight),
      visible: axRect(from: $0.visibleFrame, primaryHeight: primaryHeight)
    )
  }

  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
    return Response(ok: false, error: "window-list-failed")
  }

  let ignoredOwners: Set<String> = [
    "Window Server", "Dock", "Control Center", "Notification Center",
    "SystemUIServer", "Spotlight", "window-layout"
  ]

  var entries: [ScreenWindowEntry] = []
  for info in list {
    let layer = info[kCGWindowLayer as String] as? Int ?? -1
    if layer != 0 { continue }

    let owner = info[kCGWindowOwnerName as String] as? String ?? ""
    if ignoredOwners.contains(owner) { continue }

    let alpha = info[kCGWindowAlpha as String] as? Double ?? 1.0
    if alpha <= 0.01 { continue }

    guard
      let pid = info[kCGWindowOwnerPID as String] as? pid_t,
      let wid = info[kCGWindowNumber as String] as? CGWindowID,
      let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
      let bounds = CGRect(dictionaryRepresentation: boundsDict)
    else { continue }

    if bounds.width < 120 || bounds.height < 120 { continue }

    var bestScreen = -1
    var bestArea: CGFloat = 0
    for (idx, m) in metrics.enumerated() {
      let inter = bounds.intersection(m.full)
      if !inter.isNull {
        let area = inter.width * inter.height
        if area > bestArea {
          bestArea = area
          bestScreen = idx
        }
      }
    }
    if bestScreen < 0 || bestScreen > 1 { continue }

    let bundleId = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? owner
    entries.append(
      ScreenWindowEntry(
        windowID: wid,
        pid: pid,
        bundleId: bundleId,
        bounds: bounds,
        screenIndex: bestScreen
      )
    )
  }

  let s0 = entries.filter { $0.screenIndex == 0 }
  let s1 = entries.filter { $0.screenIndex == 1 }
  let top0 = s0.first
  let top1 = s1.first

  struct ResolvedMove {
    let entry: ScreenWindowEntry
    let app: AXUIElement
    let win: AXUIElement
    let before: Frame
    let target: Frame
    let isTop: Bool
  }

  let rawMoves: [(ScreenWindowEntry, Int, Int, Bool)]
  if allWindows {
    rawMoves =
      s0.reversed().map { ($0, 0, 1, $0.windowID == top0?.windowID) }
      + s1.reversed().map { ($0, 1, 0, $0.windowID == top1?.windowID) }
  } else {
    var pair: [(ScreenWindowEntry, Int, Int, Bool)] = []
    if let w = top0 { pair.append((w, 0, 1, true)) }
    if let w = top1 { pair.append((w, 1, 0, true)) }
    rawMoves = pair
  }

  var snapshots: [CGImage?] = [nil, nil]
  if animate, #available(macOS 14.0, *) {
    snapshots = captureDisplays([screens[0], screens[1]])
  }

  let hasOverlays = animate && snapshots[0] != nil && snapshots[1] != nil
  var overlayWindows: [(NSWindow, CALayer, CALayer, CGFloat)] = []

  if hasOverlays, let raw0 = snapshots[0], let raw1 = snapshots[1] {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    app.finishLaunching()

    let img0 = cropToVisible(raw0, screen: screens[0])
    let img1 = cropToVisible(raw1, screen: screens[1])
    let s0IsLeft = screens[0].frame.minX <= screens[1].frame.minX
    let sign0: CGFloat = s0IsLeft ? 1 : -1
    let sign1: CGFloat = -sign0

    let o0 = makeOverlayWindow(screen: screens[0], outImage: img0, inImage: img1, slideSign: sign0)
    let o1 = makeOverlayWindow(screen: screens[1], outImage: img1, inImage: img0, slideSign: sign1)
    overlayWindows = [(o0.0, o0.1, o0.2, sign0), (o1.0, o1.1, o1.2, sign1)]

    o0.0.orderFrontRegardless()
    o1.0.orderFrontRegardless()
    CATransaction.flush()
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
  }

  var response = Response(ok: true)
  let swapGroup = DispatchGroup()
  swapGroup.enter()

  DispatchQueue.global(qos: .userInteractive).async {
    defer { swapGroup.leave() }
    var resolved: [ResolvedMove] = []
    var appCache: [pid_t: AXUIElement] = [:]
    var enhancedRestore: [pid_t: Bool] = [:]

    for (entry, srcIdx, dstIdx, isTop) in rawMoves {
      let app = appCache[entry.pid] ?? AXUIElementCreateApplication(entry.pid)
      appCache[entry.pid] = app
      guard let win = findAXWindow(for: entry, application: app), let before = readFrame(win) else {
        response.failed.append(Failure(bundleId: entry.bundleId, error: "no-windows"))
        continue
      }
      if enhancedRestore[entry.pid] == nil {
        enhancedRestore[entry.pid] = disableEnhancedUI(app)
      }
      let target = computeSwappedFrame(
        bounds: entry.bounds,
        from: metrics[srcIdx].visible,
        to: metrics[dstIdx].visible
      )
      resolved.append(ResolvedMove(entry: entry, app: app, win: win, before: before, target: target, isTop: isTop))
    }

    let backgroundMoves = resolved.filter { !$0.isTop }
    let topMoves = resolved.filter { $0.isTop }

    if !backgroundMoves.isEmpty {
      DispatchQueue.concurrentPerform(iterations: backgroundMoves.count) { i in
        let m = backgroundMoves[i]
        _ = setPosition(CGPoint(x: m.target.x, y: m.target.y), on: m.win)
        _ = setSize(CGSize(width: m.target.w, height: m.target.h), on: m.win)
        _ = setPosition(CGPoint(x: m.target.x, y: m.target.y), on: m.win)
      }
    }

    if !topMoves.isEmpty {
      DispatchQueue.concurrentPerform(iterations: topMoves.count) { i in
        let m = topMoves[i]
        _ = setPosition(CGPoint(x: m.target.x, y: m.target.y), on: m.win)
        _ = setSize(CGSize(width: m.target.w, height: m.target.h), on: m.win)
        _ = setPosition(CGPoint(x: m.target.x, y: m.target.y), on: m.win)
        _ = setSize(CGSize(width: m.target.w, height: m.target.h), on: m.win)
        AXUIElementPerformAction(m.win, kAXRaiseAction as CFString)
      }
    }

    for m in resolved {
      response.applied.append(Applied(bundleId: m.entry.bundleId, before: m.before))
    }

    for (pid, wasEnabled) in enhancedRestore {
      if let app = appCache[pid] {
        restoreEnhancedUI(app, wasEnabled: wasEnabled)
      }
    }
  }

  if !overlayWindows.isEmpty {
    let duration: CFTimeInterval = 0.22
    let timing = CAMediaTimingFunction(controlPoints: 0.22, 1.0, 0.36, 1.0)
    for (win, outLayer, inLayer, sign) in overlayWindows {
      let w = win.frame.width
      let outEnd = CATransform3DConcat(
        CATransform3DMakeScale(0.95, 0.95, 1),
        CATransform3DMakeTranslation(sign * w, 0, 0)
      )
      let inStart = CATransform3DConcat(
        CATransform3DMakeScale(0.95, 0.95, 1),
        CATransform3DMakeTranslation(sign * w, 0, 0)
      )
      animateTransform(outLayer, from: CATransform3DIdentity, to: outEnd, duration: duration, timing: timing)
      animateOpacity(outLayer, from: 1.0, to: 0.45, duration: duration, timing: timing)
      animateTransform(inLayer, from: inStart, to: CATransform3DIdentity, duration: duration, timing: timing)
      animateOpacity(inLayer, from: 0.85, to: 1.0, duration: duration, timing: timing)
    }
    CATransaction.flush()

    RunLoop.main.run(until: Date(timeIntervalSinceNow: duration + 0.03))
    swapGroup.wait()
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05))

    let fadeDuration: CFTimeInterval = 0.05
    let linear = CAMediaTimingFunction(name: .linear)
    for (win, _, _, _) in overlayWindows {
      if let rootLayer = win.contentView?.layer {
        animateOpacity(rootLayer, from: 1.0, to: 0.0, duration: fadeDuration, timing: linear)
      }
    }
    CATransaction.flush()
    RunLoop.main.run(until: Date(timeIntervalSinceNow: fadeDuration + 0.01))

    for (win, _, _, _) in overlayWindows {
      win.orderOut(nil)
    }
  } else {
    swapGroup.wait()
  }

  return Response(
    ok: response.applied.isEmpty == false,
    applied: response.applied,
    failed: response.failed,
    error: response.applied.isEmpty ? "all-ops-failed" : nil
  )
}

// MARK: - Main

let arguments = CommandLine.arguments
guard arguments.count >= 2, let payload = arguments[1].data(using: .utf8) else {
  emit(Response(ok: false, error: "usage: window-layout '<json>'"))
}

guard let request = try? JSONDecoder().decode(Request.self, from: payload) else {
  emit(Response(ok: false, error: "bad-json"))
}

guard AXIsProcessTrusted() else {
  emit(Response(ok: false, error: "ax-untrusted"))
}

if let swap = request.swapScreens {
  emit(runSwapScreens(allWindows: swap.mode == "all", animate: swap.animate ?? true))
}

guard let ops = request.ops, ops.isEmpty == false else {
  emit(Response(ok: false, error: "no-ops"))
}

var response = Response(ok: true)

for op in ops {
  guard
    let running = NSWorkspace.shared.runningApplications.first(where: {
      $0.bundleIdentifier == op.bundleId
    })
  else {
    response.failed.append(Failure(bundleId: op.bundleId, error: "not-running"))
    continue
  }

  let application = AXUIElementCreateApplication(running.processIdentifier)
  guard let window = targetWindow(of: application) else {
    response.failed.append(Failure(bundleId: op.bundleId, error: "no-windows"))
    continue
  }

  // Captured BEFORE the move — this is what Restore replays.
  guard let before = readFrame(window) else {
    response.failed.append(Failure(bundleId: op.bundleId, error: "unreadable-frame"))
    continue
  }

  // A read-only op reports the rect it found and moves nothing.
  guard let frame = op.frame else {
    response.applied.append(Applied(bundleId: op.bundleId, before: before))
    continue
  }

  if apply(frame, to: window) {
    response.applied.append(Applied(bundleId: op.bundleId, before: before))
  } else {
    response.failed.append(Failure(bundleId: op.bundleId, error: "set-failed"))
  }
}

// ok reflects "at least one window moved". Tiling two apps where one has no
// windows is a partial success the caller should still stash a Restore rect
// for, so a wholly-failed run is the only false.
response = Response(
  ok: response.applied.isEmpty == false,
  applied: response.applied,
  failed: response.failed,
  error: response.applied.isEmpty ? "all-ops-failed" : nil
)
emit(response)
