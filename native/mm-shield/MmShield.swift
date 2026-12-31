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

func pixelBufferFingerprint(_ pb: CVPixelBuffer) -> [UInt8] {
  CVPixelBufferLockBaseAddress(pb, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
  guard let base = CVPixelBufferGetBaseAddress(pb) else { return [] }
  let w = CVPixelBufferGetWidth(pb)
  let h = CVPixelBufferGetHeight(pb)
  let bpr = CVPixelBufferGetBytesPerRow(pb)
  guard w > 0, h > 0, bpr >= w * 4 else { return [] }
  let ptr = base.assumingMemoryBound(to: UInt8.self)
  var out = [UInt8](repeating: 0, count: 256)
  for gy in 0..<16 {
    let y0 = min(h - 1, (gy * h + h / 4) / 16)
    let y1 = min(h - 1, (gy * h + (h * 3) / 4) / 16)
    let r0 = y0 * bpr
    let r1 = y1 * bpr
    for gx in 0..<16 {
      let x0 = min(w - 1, (gx * w + w / 4) / 16) * 4
      let x1 = min(w - 1, (gx * w + (w * 3) / 4) / 16) * 4
      var sum = 0
      let offsets = [r0 + x0, r0 + x1, r1 + x0, r1 + x1]
      for off in offsets {
        let b = Int(ptr[off])
        let g = Int(ptr[off + 1])
        let r = Int(ptr[off + 2])
        sum += (r * 77 + g * 150 + b * 29) >> 8
      }
      out[gy * 16 + gx] = UInt8(sum >> 2)
    }
  }
  return out
}

struct DiffResult {
  let similar: Bool
  let visionRoi: CGRect?
  let topLeftRoiNorm: CGRect?
}

func diffFingerprints(_ a: [UInt8], _ b: [UInt8]) -> DiffResult {
  if a.count != 256 || b.count != 256 {
    return DiffResult(similar: false, visionRoi: nil, topLeftRoiNorm: nil)
  }
  var diffCells = 0
  var minX = 16
  var maxX = -1
  var minY = 16
  var maxY = -1
  for i in 0..<256 {
    if abs(Int(a[i]) - Int(b[i])) > 10 {
      diffCells += 1
      let gx = i & 15
      let gy = i >> 4
      if gx < minX { minX = gx }
      if gx > maxX { maxX = gx }
      if gy < minY { minY = gy }
      if gy > maxY { maxY = gy }
    }
  }
  if diffCells <= 4 {
    return DiffResult(similar: true, visionRoi: nil, topLeftRoiNorm: nil)
  }
  let px0 = max(0, minX - 1)
  let px1 = min(15, maxX + 1)
  let py0 = max(0, minY - 1)
  let py1 = min(15, maxY + 1)
  let areaFrac = Double((px1 - px0 + 1) * (py1 - py0 + 1)) / 256.0
  if areaFrac >= 0.45 {
    return DiffResult(similar: false, visionRoi: nil, topLeftRoiNorm: nil)
  }
  let x = Double(px0) / 16.0
  let w = Double(px1 - px0 + 1) / 16.0
  let yTop = Double(py0) / 16.0
  let h = Double(py1 - py0 + 1) / 16.0
  let yBottom = 1.0 - Double(py1 + 1) / 16.0
  return DiffResult(
    similar: false,
    visionRoi: CGRect(x: x, y: yBottom, width: w, height: h),
    topLeftRoiNorm: CGRect(x: x, y: yTop, width: w, height: h)
  )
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
let BAR_MAX_WIDTH: Double = 960.0
let BAR_MIN_INTERVAL_MS: UInt64 = 650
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
  private var streamMode: ScanMode = .full
  private var lastHash: [UInt8]?
  private var cachedRects: [[String: Any]]?
  private var nameRangeCache: [String: [(Int, Int)]] = [:]
  private var lastRunNs: UInt64 = 0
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

  func setMode(_ next: ScanMode) -> Bool {
    stateLock.lock()
    let prev = mode
    mode = next
    if next != prev {
      lastHash = nil
      cachedRects = nil
    }
    stateLock.unlock()
    return prev != next
  }

  private func makeConfig(for targetMode: ScanMode) -> SCStreamConfiguration {
    let cfg = SCStreamConfiguration()
    cfg.queueDepth = 2
    cfg.showsCursor = false
    cfg.pixelFormat = kCVPixelFormatType_32BGRA
    if targetMode == .bar {
      let barPtH = min(ptH, BAR_MAX_PT_H)
      let barScale = min(1.0, BAR_MAX_WIDTH / max(1.0, ptW))
      cfg.sourceRect = CGRect(x: 0, y: 0, width: ptW, height: barPtH)
      cfg.width = max(2, Int((ptW * barScale).rounded()) & ~1)
      cfg.height = max(2, Int((barPtH * barScale).rounded()) & ~1)
      cfg.minimumFrameInterval = CMTime(value: Int64(max(intervalMs, BAR_MIN_INTERVAL_MS)), timescale: 1000)
    } else {
      cfg.sourceRect = CGRect(x: 0, y: 0, width: ptW, height: ptH)
      cfg.width = capW
      cfg.height = capH
      cfg.minimumFrameInterval = CMTime(value: Int64(intervalMs), timescale: 1000)
    }
    return cfg
  }

  func startStream(filter: SCContentFilter, for targetMode: ScanMode) async {
    if let existing = stream {
      if streamMode != targetMode {
        streamMode = targetMode
        let cfg = makeConfig(for: targetMode)
        try? await existing.updateConfiguration(cfg)
      }
      return
    }
    streamMode = targetMode
    let cfg = makeConfig(for: targetMode)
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
      cachedRects = nil
    }
    try? await s.stopCapture()
  }

  private func cachedNameRanges(for str: String) -> [(Int, Int)] {
    if let hit = nameRangeCache[str] { return hit }
    tagger.string = str
    var ranges: [(Int, Int)] = []
    let utf16Start = str.utf16.startIndex
    tagger.enumerateTags(
      in: str.startIndex..<str.endIndex,
      unit: .word,
      scheme: .nameType,
      options: [.omitWhitespace, .omitPunctuation, .joinNames]
    ) { tag, range in
      if tag == .personalName {
        let len = str.distance(from: range.lowerBound, to: range.upperBound)
        if len >= 3 {
          let s = str.utf16.distance(from: utf16Start, to: range.lowerBound)
          let e = str.utf16.distance(from: utf16Start, to: range.upperBound)
          ranges.append((s, e))
        }
      }
      return true
    }
    if nameRangeCache.count > 2000 {
      nameRangeCache.removeAll(keepingCapacity: true)
    }
    nameRangeCache[str] = ranges
    return ranges
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    autoreleasepool {
      guard type == .screen, sampleBuffer.isValid else { return }
      if let rawAttachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
         let first = rawAttachments.first,
         let rawStatus = first[.status] as? Int,
         let status = SCFrameStatus(rawValue: rawStatus),
         status != .complete {
        return
      }
      let activeMode = currentMode()
      guard activeMode != .off else { return }

      let minGapMs = activeMode == .bar ? max(intervalMs, BAR_MIN_INTERVAL_MS) : intervalMs
      let nowNs = DispatchTime.now().uptimeNanoseconds
      stateLock.lock()
      if busy || (nowNs >= lastRunNs && (nowNs - lastRunNs) < minGapMs * 1_000_000) {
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
      processPixelBuffer(pb, activeMode: activeMode)
    }
  }

  private func processPixelBuffer(_ pb: CVPixelBuffer, activeMode: ScanMode) {
    let t0 = DispatchTime.now().uptimeNanoseconds
    let fp = pixelBufferFingerprint(pb)
    stateLock.lock()
    let prev = lastHash
    let existingRects = cachedRects
    stateLock.unlock()

    var useRoi: CGRect? = nil
    var topLeftRoiNorm: CGRect? = nil
    if let prev = prev {
      let diff = diffFingerprints(prev, fp)
      if diff.similar {
        return
      }
      if activeMode == .full && !writeJpegEnabled && existingRects != nil,
         let vRoi = diff.visionRoi,
         let tlRoi = diff.topLeftRoiNorm {
        useRoi = vRoi
        topLeftRoiNorm = tlRoi
      }
    }

    stateLock.lock()
    lastHash = fp
    stateLock.unlock()

    let outW: Double = ptW
    let outH: Double = activeMode == .bar ? min(ptH, BAR_MAX_PT_H) : ptH

    var imgPath = ""
    if writeJpegEnabled && activeMode == .full {
      let ci = CIImage(cvPixelBuffer: pb)
      if let cg = ciContext.createCGImage(ci, from: ci.extent) {
        imgPath = (tmpDir as NSString).appendingPathComponent("mm-shield-\(getpid())-\(displayId).jpg")
        _ = writeJpeg(cg, to: imgPath)
      }
    }

    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .fast
    req.usesLanguageCorrection = false
    req.minimumTextHeight = activeMode == .bar ? 0.04 : 0.008
    if let roi = useRoi {
      req.regionOfInterest = roi
    }

    let handler = VNImageRequestHandler(cvPixelBuffer: pb, options: [:])
    do {
      try handler.perform([req])
    } catch {
      FileHandle.standardError.write("[mm-shield] ocr d\(displayId) err: \(error)\n".data(using: .utf8)!)
      return
    }

    var newRects: [[String: Any]] = []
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
        let nameOffsets = cachedNameRanges(for: str)
        if !nameOffsets.isEmpty {
          var nameBoxes: [[Int]] = []
          let utf16 = str.utf16
          for (sOff, eOff) in nameOffsets {
            guard sOff >= 0, eOff <= utf16.count, sOff < eOff else { continue }
            let startIdx = utf16.index(utf16.startIndex, offsetBy: sOff)
            let endIdx = utf16.index(utf16.startIndex, offsetBy: eOff)
            if let sub = try? cand.boundingBox(for: startIdx..<endIdx)?.boundingBox {
              let sx = Int((Double(sub.origin.x) * outW).rounded())
              let sw = Int((Double(sub.size.width) * outW).rounded())
              let sh = Int((Double(sub.size.height) * outH).rounded())
              let sy = Int(((1.0 - Double(sub.origin.y + sub.size.height)) * outH).rounded())
              nameBoxes.append([sx, sy, sw, sh])
            }
          }
          if !nameBoxes.isEmpty { item["nameBoxes"] = nameBoxes }
        }
      }
      newRects.append(item)
    }

    let finalRects: [[String: Any]]
    if let tlRoi = topLeftRoiNorm, let prevRects = existingRects {
      let roiL = tlRoi.origin.x * outW
      let roiR = (tlRoi.origin.x + tlRoi.size.width) * outW
      let roiT = tlRoi.origin.y * outH
      let roiB = (tlRoi.origin.y + tlRoi.size.height) * outH
      var merged: [[String: Any]] = []
      merged.reserveCapacity(prevRects.count + newRects.count)
      for r in prevRects {
        let rx = Double((r["x"] as? Int) ?? 0)
        let ry = Double((r["y"] as? Int) ?? 0)
        let rw = Double((r["w"] as? Int) ?? 0)
        let rh = Double((r["h"] as? Int) ?? 0)
        let overlaps = rx < roiR && (rx + rw) > roiL && ry < roiB && (ry + rh) > roiT
        if !overlaps {
          merged.append(r)
        }
      }
      merged.append(contentsOf: newRects)
      finalRects = merged
    } else {
      finalRects = newRects
    }

    if activeMode == .full {
      stateLock.lock()
      cachedRects = finalRects
      stateLock.unlock()
    }

    let elapsed = Int((DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000)
    emit([
      "displayId": Int(displayId),
      "imgPath": imgPath,
      "w": Int(ptW.rounded()),
      "h": Int(ptH.rounded()),
      "skipped": false,
      "ms": elapsed,
      "rects": finalRects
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
    let ourApps = content.applications.filter { excludedPids.contains($0.processID) }

    for display in content.displays {
      let filter = SCContentFilter(
        display: display,
        excludingApplications: ourApps,
        exceptingWindows: []
      )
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
        await worker.startStream(filter: filter, for: initialMode)
      }
    }
  }

  func applyModes(_ modesMap: [String: String]) async {
    for (key, raw) in modesMap {
      guard let idVal = UInt32(key), let nextMode = ScanMode(rawValue: raw) else { continue }
      let did = CGDirectDisplayID(idVal)
      requestedModes[did] = nextMode
      guard let worker = workers[did] else { continue }
      _ = worker.setMode(nextMode)
      if nextMode == .off {
        await worker.stopStream()
      } else if let filter = filters[did] {
        await worker.startStream(filter: filter, for: nextMode)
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
