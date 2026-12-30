import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import ImageIO
import NaturalLanguage
import ScreenCaptureKit
import UniformTypeIdentifiers
import Vision

enum ScanMode: String {
  case full
  case bar
  case off
}

struct ControlCommand: Decodable {
  let modes: [String: String]?
}

var excludedPids: Set<pid_t> = []
var tmpDir = NSTemporaryDirectory()
var intervalMs: UInt64 = 350
var maxWidth: Int = 1440
var writeJpegEnabled = false

var argv = Array(CommandLine.arguments.dropFirst())
var idx = 0
while idx < argv.count {
  let arg = argv[idx]
  if arg == "--exclude-pid", idx + 1 < argv.count, let pid = pid_t(argv[idx + 1]) {
    excludedPids.insert(pid)
    idx += 2
  } else if arg == "--tmp-dir", idx + 1 < argv.count {
    tmpDir = argv[idx + 1]
    idx += 2
  } else if arg == "--interval-ms", idx + 1 < argv.count, let ms = UInt64(argv[idx + 1]) {
    intervalMs = max(150, ms)
    idx += 2
  } else if arg == "--max-width", idx + 1 < argv.count, let mw = Int(argv[idx + 1]) {
    maxWidth = max(640, min(2560, mw))
    idx += 2
  } else if arg == "--write-jpeg" {
    writeJpegEnabled = true
    idx += 1
  } else {
    idx += 1
  }
}

guard #available(macOS 14.0, *) else {
  FileHandle.standardError.write("[mm-shield] requires macOS 14+\n".data(using: .utf8)!)
  exit(1)
}

let emitLock = NSLock()
func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj),
        let str = String(data: data, encoding: .utf8) else { return }
  emitLock.lock()
  FileHandle.standardOutput.write((str + "\n").data(using: .utf8)!)
  emitLock.unlock()
}

func frameFingerprint(_ cg: CGImage) -> [UInt8] {
  let w = 16
  let h = 16
  var pixels = [UInt8](repeating: 0, count: w * h)
  guard let ctx = CGContext(
    data: &pixels,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: w,
    space: CGColorSpaceCreateDeviceGray(),
    bitmapInfo: CGImageAlphaInfo.none.rawValue
  ) else {
    return []
  }
  ctx.interpolationQuality = .low
  ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
  return pixels
}

func framesSimilar(_ a: [UInt8], _ b: [UInt8]) -> Bool {
  if a.count != b.count || a.isEmpty { return false }
  var diffCells = 0
  for i in 0..<a.count {
    if abs(Int(a[i]) - Int(b[i])) > 10 {
      diffCells += 1
      if diffCells > 4 { return false }
    }
  }
  return true
}

func writeJpeg(_ cg: CGImage, to path: String) -> Bool {
  let url = URL(fileURLWithPath: path)
  guard let dest = CGImageDestinationCreateWithURL(
    url as CFURL,
    UTType.jpeg.identifier as CFString,
    1,
    nil
  ) else { return false }
  let props = [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary
  CGImageDestinationAddImage(dest, cg, props)
  return CGImageDestinationFinalize(dest)
}

let BAR_MAX_PT_H: Double = 165.0
let ciContext = CIContext(options: [.useSoftwareRenderer: false])

final class DisplayWorker: NSObject, SCStreamOutput {
  let displayId: CGDirectDisplayID
  let ptW: Double
  let ptH: Double
  let capW: Int
  let capH: Int
  private let queue: DispatchQueue
  private let tagger = NLTagger(tagSchemes: [.nameType])
  private let stateLock = NSLock()
  private var mode: ScanMode = .full
  private var lastHash: [UInt8]?
  private var lastRunNs: UInt64 = 0
  private var lastImage: CGImage?
  private var busy = false
  private var stream: SCStream?

  init(displayId: CGDirectDisplayID, ptW: Double, ptH: Double, capW: Int, capH: Int) {
    self.displayId = displayId
    self.ptW = ptW
    self.ptH = ptH
    self.capW = capW
    self.capH = capH
    self.queue = DispatchQueue(label: "mm-shield.d\(displayId)", qos: .utility)
    super.init()
  }

  func currentMode() -> ScanMode {
    stateLock.lock()
    let m = mode
    stateLock.unlock()
    return m
  }

  func setMode(_ next: ScanMode) -> (changed: Bool, needsRescan: Bool) {
    stateLock.lock()
    let prev = mode
    mode = next
    if next != prev {
      lastHash = nil
    }
    let needsRescan = (prev == .bar && next == .full) || (prev == .off && next != .off)
    let cached = needsRescan ? lastImage : nil
    stateLock.unlock()
    if let img = cached, next == .full {
      queue.async { [weak self] in
        self?.processImage(img, forcedMode: .full)
      }
    }
    return (prev != next, needsRescan)
  }

  func startStream(filter: SCContentFilter) async {
    if stream != nil { return }
    let cfg = SCStreamConfiguration()
    cfg.width = capW
    cfg.height = capH
    cfg.minimumFrameInterval = CMTime(value: Int64(intervalMs), timescale: 1000)
    cfg.queueDepth = 2
    cfg.showsCursor = false
    cfg.pixelFormat = kCVPixelFormatType_32BGRA
    do {
      let s = SCStream(filter: filter, configuration: cfg, delegate: nil)
      try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
      try await s.startCapture()
      stream = s
    } catch {
      FileHandle.standardError.write("[mm-shield] stream d\(displayId) err: \(error)\n".data(using: .utf8)!)
    }
  }

  func stopStream() async {
    guard let s = stream else { return }
    stream = nil
    stateLock.withLock {
      lastHash = nil
      lastImage = nil
    }
    try? await s.stopCapture()
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sampleBuffer.isValid else { return }
    let m = currentMode()
    guard m != .off else { return }

    let nowNs = DispatchTime.now().uptimeNanoseconds
    stateLock.lock()
    if busy || (nowNs >= lastRunNs && (nowNs - lastRunNs) < intervalMs * 1_000_000) {
      stateLock.unlock()
      return
    }
    busy = true
    lastRunNs = nowNs
    stateLock.unlock()

    defer {
      stateLock.lock()
      busy = false
      stateLock.unlock()
    }

    guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    let ci = CIImage(cvPixelBuffer: pb)
    guard let cg = ciContext.createCGImage(ci, from: ci.extent) else { return }

    stateLock.lock()
    lastImage = cg
    stateLock.unlock()

    processImage(cg, forcedMode: nil)
  }

  private func processImage(_ fullCg: CGImage, forcedMode: ScanMode?) {
    let t0 = DispatchTime.now().uptimeNanoseconds
    let activeMode = forcedMode ?? currentMode()
    guard activeMode != .off else { return }

    let targetCg: CGImage
    let outW: Double = ptW
    let outH: Double
    if activeMode == .bar {
      let frac = min(1.0, BAR_MAX_PT_H / max(1.0, ptH))
      let barPxH = max(8, Int((Double(fullCg.height) * frac).rounded()))
      if let cropped = fullCg.cropping(to: CGRect(x: 0, y: 0, width: fullCg.width, height: barPxH)) {
        targetCg = cropped
        outH = ptH * (Double(barPxH) / Double(max(1, fullCg.height)))
      } else {
        targetCg = fullCg
        outH = ptH
      }
    } else {
      targetCg = fullCg
      outH = ptH
    }

    let fp = frameFingerprint(targetCg)
    stateLock.lock()
    let prev = lastHash
    if forcedMode == nil, let prev = prev, framesSimilar(prev, fp) {
      stateLock.unlock()
      let elapsed = Int((DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000)
      emit([
        "displayId": Int(displayId),
        "skipped": true,
        "ms": elapsed
      ])
      return
    }
    lastHash = fp
    stateLock.unlock()

    var imgPath = ""
    if writeJpegEnabled && activeMode == .full {
      imgPath = (tmpDir as NSString).appendingPathComponent("mm-shield-\(getpid())-\(displayId).jpg")
      _ = writeJpeg(fullCg, to: imgPath)
    }

    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .fast
    req.usesLanguageCorrection = false
    req.minimumTextHeight = activeMode == .bar ? 0.04 : 0.008

    let handler = VNImageRequestHandler(cgImage: targetCg, options: [:])
    do {
      try handler.perform([req])
    } catch {
      FileHandle.standardError.write("[mm-shield] ocr d\(displayId) err: \(error)\n".data(using: .utf8)!)
      return
    }

    var rects: [[String: Any]] = []
    for obs in req.results ?? [] {
      guard let cand = obs.topCandidates(1).first else { continue }
      let bb = obs.boundingBox
      let xPt = Int((Double(bb.origin.x) * outW).rounded())
      let wPt = Int((Double(bb.size.width) * outW).rounded())
      let hPt = Int((Double(bb.size.height) * outH).rounded())
      let yPt = Int(((1.0 - Double(bb.origin.y + bb.size.height)) * outH).rounded())
      var item: [String: Any] = [
        "text": cand.string,
        "x": xPt,
        "y": yPt,
        "w": wPt,
        "h": hPt,
        "conf": cand.confidence
      ]
      if activeMode == .full {
        let str = cand.string
        tagger.string = str
        var nameBoxes: [[Int]] = []
        tagger.enumerateTags(
          in: str.startIndex..<str.endIndex,
          unit: .word,
          scheme: .nameType,
          options: [.omitWhitespace, .omitPunctuation, .joinNames]
        ) { tag, range in
          if tag == .personalName {
            let len = str.distance(from: range.lowerBound, to: range.upperBound)
            if len >= 3, let sub = try? cand.boundingBox(for: range)?.boundingBox {
              let sx = Int((Double(sub.origin.x) * outW).rounded())
              let sw = Int((Double(sub.size.width) * outW).rounded())
              let sh = Int((Double(sub.size.height) * outH).rounded())
              let sy = Int(((1.0 - Double(sub.origin.y + sub.size.height)) * outH).rounded())
              nameBoxes.append([sx, sy, sw, sh])
            }
          }
          return true
        }
        if !nameBoxes.isEmpty { item["nameBoxes"] = nameBoxes }
      }
      rects.append(item)
    }

    let elapsed = Int((DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000)
    emit([
      "displayId": Int(displayId),
      "imgPath": imgPath,
      "w": Int(ptW.rounded()),
      "h": Int(ptH.rounded()),
      "skipped": false,
      "ms": elapsed,
      "rects": rects
    ])
  }
}

actor ShieldCoordinator {
  private var workers: [CGDirectDisplayID: DisplayWorker] = [:]
  private var filters: [CGDirectDisplayID: SCContentFilter] = [:]
  private var requestedModes: [CGDirectDisplayID: ScanMode] = [:]

  func bootstrap() async throws {
    let content = try await SCShareableContent.excludingDesktopWindows(
      false, onScreenWindowsOnly: true
    )
    let ourWindows = content.windows.filter { window in
      guard let pid = window.owningApplication?.processID else { return false }
      return excludedPids.contains(pid)
    }

    for display in content.displays {
      let filter = SCContentFilter(display: display, excludingWindows: ourWindows)
      let ptW = max(1.0, Double(filter.contentRect.width))
      let ptH = max(1.0, Double(filter.contentRect.height))
      let scale = min(1.0, Double(maxWidth) / ptW)
      let capW = max(2, Int((ptW * scale).rounded()) & ~1)
      let capH = max(2, Int((ptH * scale).rounded()) & ~1)
      let worker = DisplayWorker(
        displayId: display.displayID,
        ptW: ptW,
        ptH: ptH,
        capW: capW,
        capH: capH
      )
      workers[display.displayID] = worker
      filters[display.displayID] = filter
      let initialMode = requestedModes[display.displayID] ?? .full
      _ = worker.setMode(initialMode)
      if initialMode != .off {
        await worker.startStream(filter: filter)
      }
    }
  }

  func applyModes(_ modesMap: [String: String]) async {
    for (key, raw) in modesMap {
      guard let idVal = UInt32(key), let nextMode = ScanMode(rawValue: raw) else { continue }
      let did = CGDirectDisplayID(idVal)
      requestedModes[did] = nextMode
      guard let worker = workers[did] else { continue }
      let _ = worker.setMode(nextMode)
      if nextMode == .off {
        await worker.stopStream()
      } else if let filter = filters[did] {
        await worker.startStream(filter: filter)
      }
    }
  }
}

let coordinator = ShieldCoordinator()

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
      if let cmd = try? JSONDecoder().decode(ControlCommand.self, from: line),
         let modes = cmd.modes {
        Task { await coordinator.applyModes(modes) }
      }
    }
  }
}

Task {
  do {
    try await coordinator.bootstrap()
  } catch {
    FileHandle.standardError.write("[mm-shield] fatal: \(error)\n".data(using: .utf8)!)
    exit(1)
  }
}

dispatchMain()
