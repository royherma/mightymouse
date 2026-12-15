import Cocoa

let raw = CommandLine.arguments.dropFirst().joined(separator: " ")
let msg = raw
  .replacingOccurrences(of: "^(hey mighty,?\\s+)?(use\\s+)?skydive\\s+(to\\s+|:)?", with: "", options: [.regularExpression, .caseInsensitive])
  .trimmingCharacters(in: .whitespacesAndNewlines)
if msg.isEmpty { print("empty message"); exit(2) }

let sky = "com.openai.sky.dive"

func front() -> String { NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?" }
func attr<T>(_ el: AXUIElement, _ name: String) -> T? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success else { return nil }
  return v as? T
}

func frameOf(_ el: AXUIElement) -> CGRect? {
  var p = CGPoint.zero, s = CGSize.zero
  if let pv: AXValue = attr(el, kAXPositionAttribute) { AXValueGetValue(pv, .cgPoint, &p) }
  if let sv: AXValue = attr(el, kAXSizeAttribute) { AXValueGetValue(sv, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}

func textArea(_ el: AXUIElement) -> AXUIElement? {
  if (attr(el, kAXRoleAttribute) as String?) == "AXTextArea" { return el }
  for c in (attr(el, kAXChildrenAttribute) as [AXUIElement]?) ?? [] { if let t = textArea(c) { return t } }
  return nil
}

func launcherTextFrame(_ pid: pid_t) -> CGRect? {
  let app = AXUIElementCreateApplication(pid)
  guard let wins: [AXUIElement] = attr(app, kAXWindowsAttribute) else { return nil }
  for w in wins where (attr(w, kAXTitleAttribute) as String?) == "Skydive Launcher" {
    return textArea(w).flatMap(frameOf)
  }
  return nil
}

func focusedPid() -> pid_t {
  let sys = AXUIElementCreateSystemWide()
  guard let el: AXUIElement = attr(sys, kAXFocusedUIElementAttribute) else { return -1 }
  var pid: pid_t = -1; AXUIElementGetPid(el, &pid); return pid
}

var skyPid: pid_t = -1
func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) -> Bool {
  guard focusedPid() == skyPid || front() == sky else {
    print("ABORT focus pid=\(focusedPid()) front=\(front())")
    return false
  }
  for down in [true, false] {
    let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
    e.flags = flags
    e.post(tap: .cghidEventTap)
    usleep(15000)
  }
  return true
}

let running = NSRunningApplication.runningApplications(withBundleIdentifier: sky).first
if running == nil || launcherTextFrame(running!.processIdentifier) == nil {
  NSWorkspace.shared.open(URL(fileURLWithPath: "/Users/pat/.codex/skydive/Skydive.app"))
}
var frame: CGRect? = nil
for _ in 0..<40 {
  if let pid = NSRunningApplication.runningApplications(withBundleIdentifier: sky).first?.processIdentifier,
     let f = launcherTextFrame(pid) { frame = f; skyPid = pid; break }
  usleep(50000)
}
guard let f = frame else { print("ABORT no launcher"); exit(1) }

let saved = CGEvent(source: nil)!.location
let pt = CGPoint(x: f.midX, y: f.midY)
for t in [CGEventType.leftMouseDown, .leftMouseUp] {
  CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: pt, mouseButton: .left)!.post(tap: .cghidEventTap)
  usleep(40000)
}
CGWarpMouseCursorPosition(saved)
usleep(200000)

let pb = NSPasteboard.general
let old = pb.string(forType: .string)
pb.clearContents(); pb.setString(msg, forType: .string)
let ok = key(0, .maskCommand) && key(9, .maskCommand)
usleep(250000)
let sent = ok && key(36)
usleep(300000)
pb.clearContents(); if let s = old { pb.setString(s, forType: .string) }
print(sent ? "sent at \(pt): \(msg)" : "not sent")
exit(sent ? 0 : 1)
