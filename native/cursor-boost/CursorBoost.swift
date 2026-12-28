import Cocoa
import CoreGraphics

final class BoostState {
  var multiplier: Double
  var remX: Double = 0
  var remY: Double = 0
  var pendingWarpX: Double = 0
  var pendingWarpY: Double = 0
  var lastEventTime: CFAbsoluteTime = 0
  var tap: CFMachPort?

  init(multiplier: Double) {
    self.multiplier = multiplier
  }
}

func clampToDisplays(_ pt: CGPoint) -> CGPoint {
  var count: UInt32 = 0
  CGGetActiveDisplayList(0, nil, &count)
  guard count > 0 else { return pt }
  var displays = [CGDirectDisplayID](repeating: 0, count: Int(count))
  CGGetActiveDisplayList(count, &displays, &count)

  for d in displays {
    let b = CGDisplayBounds(d)
    if b.contains(pt) { return pt }
  }

  var best = pt
  var bestDist = Double.greatestFiniteMagnitude
  for d in displays {
    let b = CGDisplayBounds(d)
    let cx = min(max(pt.x, b.minX), b.maxX - 1)
    let cy = min(max(pt.y, b.minY), b.maxY - 1)
    let dist = hypot(pt.x - cx, pt.y - cy)
    if dist < bestDist {
      bestDist = dist
      best = CGPoint(x: cx, y: cy)
    }
  }
  return best
}

let initialMultiplier: Double = {
  if CommandLine.arguments.count > 1, let v = Double(CommandLine.arguments[1]) {
    return min(max(v, 1.0), 3.0)
  }
  return 1.5
}()

let state = BoostState(multiplier: initialMultiplier)

let mask: CGEventMask =
  (1 << CGEventType.mouseMoved.rawValue)
  | (1 << CGEventType.leftMouseDragged.rawValue)
  | (1 << CGEventType.rightMouseDragged.rawValue)
  | (1 << CGEventType.otherMouseDragged.rawValue)

guard
  let tap = CGEvent.tapCreate(
    tap: .cgSessionEventTap,
    place: .headInsertEventTap,
    options: .defaultTap,
    eventsOfInterest: mask,
    callback: { _, type, event, userInfo in
      guard let userInfo else { return Unmanaged.passUnretained(event) }
      let st = Unmanaged<BoostState>.fromOpaque(userInfo).takeUnretainedValue()

      if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let t = st.tap { CGEvent.tapEnable(tap: t, enable: true) }
        return Unmanaged.passUnretained(event)
      }

      if event.getIntegerValueField(.eventSourceUserData) != 0 {
        return Unmanaged.passUnretained(event)
      }

      // macOS adds our previous CGWarp delta into the next event's mouseEventDeltaX/Y; subtract it to prevent feedback amplification.
      let rawDx = Double(event.getIntegerValueField(.mouseEventDeltaX))
      let rawDy = Double(event.getIntegerValueField(.mouseEventDeltaY))
      let realDx = rawDx - st.pendingWarpX
      let realDy = rawDy - st.pendingWarpY
      st.pendingWarpX = 0
      st.pendingWarpY = 0

      let now = CFAbsoluteTimeGetCurrent()
      if now - st.lastEventTime > 0.2 {
        st.remX = 0
        st.remY = 0
      }
      st.lastEventTime = now

      let mult = st.multiplier
      if mult <= 1.001 || (realDx == 0 && realDy == 0) {
        return Unmanaged.passUnretained(event)
      }

      let extraX = (mult - 1.0) * realDx + st.remX
      let extraY = (mult - 1.0) * realDy + st.remY
      let stepX = extraX.rounded(.towardZero)
      let stepY = extraY.rounded(.towardZero)
      st.remX = extraX - stepX
      st.remY = extraY - stepY

      if stepX == 0 && stepY == 0 { return Unmanaged.passUnretained(event) }

      let cur = event.location
      let target = clampToDisplays(CGPoint(x: cur.x + stepX, y: cur.y + stepY))
      let appliedX = target.x - cur.x
      let appliedY = target.y - cur.y
      if appliedX == 0 && appliedY == 0 { return Unmanaged.passUnretained(event) }

      st.pendingWarpX = appliedX
      st.pendingWarpY = appliedY
      CGWarpMouseCursorPosition(target)
      CGAssociateMouseAndMouseCursorPosition(1)
      event.location = target
      event.setIntegerValueField(.mouseEventDeltaX, value: Int64((realDx + appliedX).rounded()))
      event.setIntegerValueField(.mouseEventDeltaY, value: Int64((realDy + appliedY).rounded()))

      return Unmanaged.passUnretained(event)
    },
    userInfo: Unmanaged.passUnretained(state).toOpaque()
  )
else {
  FileHandle.standardError.write(Data("cursor-boost: tapCreate failed (Accessibility denied)\n".utf8))
  exit(2)
}

state.tap = tap
let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)

DispatchQueue.global(qos: .utility).async {
  while let line = readLine() {
    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
    if let v = Double(trimmed) {
      let clamped = min(max(v, 1.0), 3.0)
      DispatchQueue.main.async {
        state.multiplier = clamped
        state.remX = 0
        state.remY = 0
      }
    }
  }
}

let parentPid = getppid()
let parentSource: DispatchSourceProcess? = parentPid > 1 ? {
  let src = DispatchSource.makeProcessSource(identifier: parentPid, eventMask: .exit, queue: .global())
  src.setEventHandler { exit(0) }
  src.resume()
  return src
}() : nil
_ = parentSource

print("ready \(initialMultiplier)")
fflush(stdout)

CFRunLoopRun()
