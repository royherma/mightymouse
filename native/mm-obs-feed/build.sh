#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Compiling MmObsFeed.swift..."
swiftc \
  -O \
  -target arm64-apple-macos14 \
  -framework ScreenCaptureKit \
  -framework CoreGraphics \
  -framework CoreImage \
  -framework CoreMedia \
  -framework ImageIO \
  -framework UniformTypeIdentifiers \
  -framework Network \
  -framework Foundation \
  MmObsFeed.swift \
  -o mm-obs-feed

echo "Build succeeded: $(pwd)/mm-obs-feed"
echo "  size: $(du -sh mm-obs-feed | cut -f1)"
