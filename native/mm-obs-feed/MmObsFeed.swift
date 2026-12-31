import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import ImageIO
import Network
import ScreenCaptureKit
import UniformTypeIdentifiers

struct BlurRect: Decodable {
  let x: Double
  let y: Double
  let w: Double
  let h: Double
}

struct BoxSnapshot: Decodable {
  let ts: Int64
  let style: String?
  let boxes: [BlurRect]
}

struct BufferedFrame {
  let ts: Int64
  let image: CGImage
}

var portNum: UInt16 = 5218
var delayMs: Int64 = 2000
var targetDisplayId: CGDirectDisplayID?
var excludedPids: Set<pid_t> = []
var fpsTarget: Int = 18
var maxWidth: Int = 1440

var argv = Array(CommandLine.arguments.dropFirst())
var idx = 0
while idx < argv.count {
  let arg = argv[idx]
  if arg == "--port", idx + 1 < argv.count, let p = UInt16(argv[idx + 1]) {
    portNum = p
    idx += 2
  } else if arg == "--delay-ms", idx + 1 < argv.count, let d = Int64(argv[idx + 1]) {
    delayMs = max(0, min(10_000, d))
    idx += 2
  } else if arg == "--display-id", idx + 1 < argv.count, let did = UInt32(argv[idx + 1]) {
    targetDisplayId = did
    idx += 2
  } else if arg == "--exclude-pid", idx + 1 < argv.count, let pid = pid_t(argv[idx + 1]) {
    excludedPids.insert(pid)
    idx += 2
  } else if arg == "--fps", idx + 1 < argv.count, let f = Int(argv[idx + 1]) {
    fpsTarget = max(5, min(30, f))
    idx += 2
  } else if arg == "--max-width", idx + 1 < argv.count, let mw = Int(argv[idx + 1]) {
    maxWidth = max(640, min(2560, mw))
    idx += 2
  } else {
    idx += 1
  }
}

guard #available(macOS 14.0, *) else {
  FileHandle.standardError.write("[mm-obs-feed] requires macOS 14+\n".data(using: .utf8)!)
  exit(1)
}

func nowMs() -> Int64 {
  Int64(Date().timeIntervalSince1970 * 1000)
}

final class FeedState {
  let lock = NSLock()
  var frames: [BufferedFrame] = []
  var snapshots: [BoxSnapshot] = []
  var displayWidth: Double = 1680
  var displayHeight: Double = 1050
  var clients: [ObjectIdentifier: NWConnection] = [:]
  var latestJpeg: Data?

  func pushFrame(_ img: CGImage, ts: Int64) {
    lock.lock()
    frames.append(BufferedFrame(ts: ts, image: img))
    let maxKeep = max(12, Int(delayMs / 1000 + 2) * fpsTarget)
    if frames.count > maxKeep {
      frames.removeFirst(frames.count - maxKeep)
    }
    lock.unlock()
  }

  func pushSnapshot(_ snap: BoxSnapshot) {
    lock.lock()
    snapshots.append(snap)
    let cutoff = nowMs() - delayMs - 5_000
    if let inForce = snapshots.lastIndex(where: { $0.ts < cutoff }) {
      snapshots.removeFirst(inForce)
    }
    if snapshots.count > 120 {
      snapshots.removeFirst(snapshots.count - 120)
    }
    lock.unlock()
  }

  func popMatureFrame(at now: Int64) -> (BufferedFrame, BoxSnapshot?)? {
    lock.lock()
    defer { lock.unlock() }
    guard let first = frames.first, now - first.ts >= delayMs else { return nil }
    var chosen = first
    while frames.count > 1, now - frames[1].ts >= delayMs {
      frames.removeFirst()
      chosen = frames[0]
    }
    frames.removeFirst()

    let windowEnd = chosen.ts + delayMs
    let inForce = snapshots.lastIndex { $0.ts <= chosen.ts } ?? 0
    let relevant = snapshots[min(inForce, snapshots.count)...].prefix { $0.ts <= windowEnd }
    guard let newest = relevant.last else { return (chosen, nil) }
    let style = relevant.contains { $0.style == "strong" } ? "strong" : newest.style
    return (chosen, BoxSnapshot(ts: newest.ts, style: style, boxes: relevant.flatMap(\.boxes)))
  }

  func addClient(_ conn: NWConnection) -> Bool {
    lock.lock()
    let wasEmpty = clients.isEmpty
    clients[ObjectIdentifier(conn)] = conn
    lock.unlock()
    return wasEmpty
  }

  func removeClient(_ conn: NWConnection) -> Bool {
    lock.lock()
    clients.removeValue(forKey: ObjectIdentifier(conn))
    let nowEmpty = clients.isEmpty
    if nowEmpty {
      frames.removeAll(keepingCapacity: false)
    }
    lock.unlock()
    return nowEmpty
  }

  func hasClients() -> Bool {
    lock.lock()
    let ok = !clients.isEmpty
    lock.unlock()
    return ok
  }

  func activeClients() -> [NWConnection] {
    lock.lock()
    let list = Array(clients.values)
    lock.unlock()
    return list
  }

  func stats() -> (clients: Int, buffered: Int) {
    lock.lock()
    let c = clients.count
    let b = frames.count
    lock.unlock()
    return (c, b)
  }
}

let state = FeedState()
let ciContext = CIContext(options: [.useSoftwareRenderer: false])

actor CaptureController {
  private var filter: SCContentFilter?
  private var cfg: SCStreamConfiguration?
  private var stream: SCStream?
  private var starting = false

  func configure(filter: SCContentFilter, cfg: SCStreamConfiguration) {
    self.filter = filter
    self.cfg = cfg
  }

  func isCapturing() -> Bool {
    stream != nil
  }

  func startIfNeeded() async {
    guard stream == nil, !starting, let filter = filter, let cfg = cfg else { return }
    starting = true
    defer { starting = false }
    do {
      let s = SCStream(filter: filter, configuration: cfg, delegate: nil)
      try s.addStreamOutput(outputDelegate, type: .screen, sampleHandlerQueue: outputQueue)
      try await s.startCapture()
      if state.hasClients() {
        stream = s
      } else {
        try? await s.stopCapture()
      }
    } catch {
      FileHandle.standardError.write("[mm-obs-feed] capture start err: \(error)\n".data(using: .utf8)!)
    }
  }

  func stopIfIdle() async {
    guard !state.hasClients(), let s = stream else { return }
    stream = nil
    try? await s.stopCapture()
  }
}

let captureController = CaptureController()

func compositeBlurred(_ base: CGImage, snap: BoxSnapshot?, dispW: Double, dispH: Double) -> CGImage {
  guard let snap = snap, !snap.boxes.isEmpty else { return base }
  let imgW = Double(base.width)
  let imgH = Double(base.height)
  guard dispW > 0, dispH > 0, imgW > 0, imgH > 0 else { return base }

  let sx = imgW / dispW
  let sy = imgH / dispH
  let strong = snap.style == "strong"
  let radius = strong ? 18.0 : 12.0
  let pad = radius * 3.0
  let baseCI = CIImage(cgImage: base)
  let clamped = baseCI.clampedToExtent()

  var current = baseCI
  for b in snap.boxes {
    let rx = max(0, b.x * sx)
    let rw = min(imgW - rx, b.w * sx)
    let rh = min(imgH, b.h * sy)
    let ryTop = max(0, b.y * sy)
    let ry = max(0, imgH - ryTop - rh)
    if rw < 2 || rh < 2 { continue }
    let rect = CGRect(x: rx, y: ry, width: rw, height: rh)
    let padded = rect.insetBy(dx: -pad, dy: -pad)
    var patch = clamped
      .cropped(to: padded)
      .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: radius])
      .cropped(to: rect)
    if strong {
      let dark = CIImage(color: CIColor(red: 0.055, green: 0.063, blue: 0.086, alpha: 0.72)).cropped(to: rect)
      patch = dark.composited(over: patch)
    }
    current = patch.composited(over: current)
  }
  return ciContext.createCGImage(current, from: baseCI.extent) ?? base
}

func encodeJpeg(_ cg: CGImage) -> Data? {
  let data = NSMutableData()
  guard let dest = CGImageDestinationCreateWithData(
    data,
    UTType.jpeg.identifier as CFString,
    1,
    nil
  ) else { return nil }
  let props = [kCGImageDestinationLossyCompressionQuality: 0.78] as CFDictionary
  CGImageDestinationAddImage(dest, cg, props)
  guard CGImageDestinationFinalize(dest) else { return nil }
  return data as Data
}

final class StreamOutput: NSObject, SCStreamOutput {
  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sampleBuffer.isValid, state.hasClients() else { return }
    guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    let ci = CIImage(cvPixelBuffer: pb)
    if let cg = ciContext.createCGImage(ci, from: ci.extent) {
      state.pushFrame(cg, ts: nowMs())
    }
  }
}

let INDEX_HTML = """
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>MightyMouse OBS Buffered Feed</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
  img { width: 100vw; height: 100vh; object-fit: contain; display: block; }
</style>
</head>
<body>
<img src="/stream.mjpg" alt="MightyMouse Safe Feed" />
</body>
</html>
"""

func handleHttpConnection(_ conn: NWConnection) {
  conn.start(queue: .global(qos: .userInitiated))
  conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, _, err in
    if err != nil || data == nil {
      conn.cancel()
      return
    }
    let req = String(data: data!, encoding: .utf8) ?? ""
    let firstLine = req.split(separator: "\r\n").first ?? ""
    let path = firstLine.split(separator: " ").dropFirst().first.map(String.init) ?? "/"

    if path.hasPrefix("/stream.mjpg") {
      let header = "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=mmframe\r\nCache-Control: no-cache, no-store\r\nPragma: no-cache\r\nConnection: close\r\n\r\n"
      conn.send(content: header.data(using: .utf8), completion: .contentProcessed { sendErr in
        if sendErr != nil {
          conn.cancel()
          return
        }
        let becameActive = state.addClient(conn)
        if becameActive {
          Task { await captureController.startIfNeeded() }
        }
        conn.stateUpdateHandler = { st in
          if case .failed = st {
            if state.removeClient(conn) {
              Task { await captureController.stopIfIdle() }
            }
          } else if case .cancelled = st {
            if state.removeClient(conn) {
              Task { await captureController.stopIfIdle() }
            }
          }
        }
      })
    } else if path.hasPrefix("/health") {
      Task {
        let st = state.stats()
        let capturing = await captureController.isCapturing()
        let body = "{\"ok\":true,\"delayMs\":\(delayMs),\"fps\":\(fpsTarget),\"clients\":\(st.clients),\"buffered\":\(st.buffered),\"capturing\":\(capturing)}"
        let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
        conn.send(content: resp.data(using: .utf8), completion: .contentProcessed { _ in conn.cancel() })
      }
    } else {
      let body = INDEX_HTML
      let resp = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
      conn.send(content: resp.data(using: .utf8), completion: .contentProcessed { _ in conn.cancel() })
    }
  }
}

func startHttpServer() throws {
  let params = NWParameters.tcp
  params.allowLocalEndpointReuse = true
  guard let nwPort = NWEndpoint.Port(rawValue: portNum) else {
    throw NSError(domain: "mm-obs-feed", code: 1)
  }
  params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: nwPort)
  let listener = try NWListener(using: params)
  listener.newConnectionHandler = { conn in
    handleHttpConnection(conn)
  }
  listener.start(queue: .global(qos: .userInitiated))
}

DispatchQueue.global(qos: .background).async {
  var buf = Data()
  while true {
    let chunk = FileHandle.standardInput.availableData
    if chunk.isEmpty {
      exit(0)
    }
    buf.append(chunk)
    while let nl = buf.firstIndex(of: 10) {
      let line = buf.subdata(in: 0..<nl)
      buf.removeSubrange(0...nl)
      if let snap = try? JSONDecoder().decode(BoxSnapshot.self, from: line) {
        state.pushSnapshot(snap)
      }
    }
  }
}

let outputDelegate = StreamOutput()
let outputQueue = DispatchQueue(label: "mm-obs-feed.capture", qos: .userInitiated)

Task {
  do {
    try startHttpServer()
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard
      let display = (targetDisplayId.flatMap { id in
        content.displays.first { $0.displayID == id }
      }) ?? content.displays.first
    else {
      FileHandle.standardError.write("[mm-obs-feed] no display\n".data(using: .utf8)!)
      exit(1)
    }
    let ourWindows = content.windows.filter { w in
      guard let pid = w.owningApplication?.processID else { return false }
      return excludedPids.contains(pid)
    }
    let filter = SCContentFilter(display: display, excludingWindows: ourWindows)
    state.displayWidth = Double(filter.contentRect.width)
    state.displayHeight = Double(filter.contentRect.height)

    let cfg = SCStreamConfiguration()
    let scale = min(1.0, Double(maxWidth) / max(1.0, state.displayWidth))
    cfg.width = max(2, Int((state.displayWidth * scale).rounded()) & ~1)
    cfg.height = max(2, Int((state.displayHeight * scale).rounded()) & ~1)
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fpsTarget))
    cfg.queueDepth = 3
    cfg.showsCursor = true
    cfg.pixelFormat = kCVPixelFormatType_32BGRA

    await captureController.configure(filter: filter, cfg: cfg)
    if state.hasClients() {
      await captureController.startIfNeeded()
    }

    let ready = "{\"ready\":true,\"port\":\(portNum),\"delayMs\":\(delayMs),\"displayId\":\(display.displayID),\"width\":\(cfg.width),\"height\":\(cfg.height)}\n"
    FileHandle.standardOutput.write(ready.data(using: .utf8)!)

    let tickNs = UInt64(1_000_000_000 / max(1, fpsTarget))
    let idleNs: UInt64 = 250_000_000
    while true {
      if !state.hasClients() {
        try? await Task.sleep(nanoseconds: idleNs)
        continue
      }
      if let (frame, snap) = state.popMatureFrame(at: nowMs()) {
        let clients = state.activeClients()
        if !clients.isEmpty {
          let composited = compositeBlurred(
            frame.image,
            snap: snap,
            dispW: state.displayWidth,
            dispH: state.displayHeight
          )
          if let jpg = encodeJpeg(composited) {
            var packet = Data("--mmframe\r\nContent-Type: image/jpeg\r\nContent-Length: \(jpg.count)\r\n\r\n".utf8)
            packet.append(jpg)
            packet.append(Data("\r\n".utf8))
            for conn in clients {
              conn.send(content: packet, completion: .contentProcessed { err in
                if err != nil {
                  if state.removeClient(conn) {
                    Task { await captureController.stopIfIdle() }
                  }
                  conn.cancel()
                }
              })
            }
          }
        }
      }
      try? await Task.sleep(nanoseconds: tickNs)
    }
  } catch {
    FileHandle.standardError.write("[mm-obs-feed] fatal: \(error)\n".data(using: .utf8)!)
    exit(1)
  }
}

dispatchMain()
