import CoreGraphics
import Foundation
import ImageIO
import NaturalLanguage
import ScreenCaptureKit
import UniformTypeIdentifiers
import Vision

var excludedPids: Set<pid_t> = []
var tmpDir = NSTemporaryDirectory()
var intervalMs: UInt64 = 200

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
    intervalMs = max(80, ms)
    idx += 2
  } else {
    idx += 1
  }
}

guard #available(macOS 14.0, *) else {
  FileHandle.standardError.write("[mm-shield] requires macOS 14+\n".data(using: .utf8)!)
  exit(1)
}

DispatchQueue.global(qos: .background).async {
  while true {
    let data = FileHandle.standardInput.availableData
    if data.isEmpty {
      exit(0)
    }
  }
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

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj),
        let str = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write((str + "\n").data(using: .utf8)!)
}

let tagger = NLTagger(tagSchemes: [.nameType])
var lastHashes: [CGDirectDisplayID: [UInt8]] = [:]

Task {
  while true {
    do {
      let content = try await SCShareableContent.excludingDesktopWindows(
        false, onScreenWindowsOnly: true
      )
      let ourWindows = content.windows.filter { window in
        guard let pid = window.owningApplication?.processID else { return false }
        return excludedPids.contains(pid)
      }

      for display in content.displays {
        let t0 = DispatchTime.now()
        let filter = SCContentFilter(display: display, excludingWindows: ourWindows)
        let cfg = SCStreamConfiguration()
        let ptW = max(1, Int(filter.contentRect.width.rounded()))
        let ptH = max(1, Int(filter.contentRect.height.rounded()))
        cfg.width = ptW
        cfg.height = ptH
        cfg.showsCursor = false

        let cg = try await SCScreenshotManager.captureImage(
          contentFilter: filter, configuration: cfg
        )
        let fp = frameFingerprint(cg)
        if let prev = lastHashes[display.displayID], framesSimilar(prev, fp) {
          let elapsed = Int((DispatchTime.now().uptimeNanoseconds - t0.uptimeNanoseconds) / 1_000_000)
          emit([
            "displayId": Int(display.displayID),
            "skipped": true,
            "ms": elapsed
          ])
          continue
        }
        lastHashes[display.displayID] = fp

        let imgPath = (tmpDir as NSString).appendingPathComponent("mm-shield-\(getpid())-\(display.displayID).jpg")
        _ = writeJpeg(cg, to: imgPath)

        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = false
        let handler = VNImageRequestHandler(cgImage: cg, options: [:])
        try handler.perform([req])

        let imgW = CGFloat(cg.width)
        let imgH = CGFloat(cg.height)
        var rects: [[String: Any]] = []
        for obs in req.results ?? [] {
          guard let cand = obs.topCandidates(1).first else { continue }
          let bb = obs.boundingBox
          let xPx = Int((bb.origin.x * imgW).rounded())
          let wPx = Int((bb.size.width * imgW).rounded())
          let hPx = Int((bb.size.height * imgH).rounded())
          let yPx = Int(((1 - (bb.origin.y + bb.size.height)) * imgH).rounded())
          var item: [String: Any] = [
            "text": cand.string,
            "x": xPx,
            "y": yPx,
            "w": wPx,
            "h": hPx,
            "conf": cand.confidence
          ]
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
                let sx = Int((sub.origin.x * imgW).rounded())
                let sw = Int((sub.size.width * imgW).rounded())
                let sh = Int((sub.size.height * imgH).rounded())
                let sy = Int(((1 - (sub.origin.y + sub.size.height)) * imgH).rounded())
                nameBoxes.append([sx, sy, sw, sh])
              }
            }
            return true
          }
          if !nameBoxes.isEmpty { item["nameBoxes"] = nameBoxes }
          rects.append(item)
        }

        let elapsed = Int((DispatchTime.now().uptimeNanoseconds - t0.uptimeNanoseconds) / 1_000_000)
        emit([
          "displayId": Int(display.displayID),
          "imgPath": imgPath,
          "w": Int(imgW),
          "h": Int(imgH),
          "skipped": false,
          "ms": elapsed,
          "rects": rects
        ])
      }
    } catch {
      FileHandle.standardError.write("[mm-shield] loop error: \(error)\n".data(using: .utf8)!)
    }
    try? await Task.sleep(nanoseconds: intervalMs * 1_000_000)
  }
}

dispatchMain()
