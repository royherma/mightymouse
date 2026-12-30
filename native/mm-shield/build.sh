#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Compiling MmShield.swift..."
swiftc \
  -O \
  -target arm64-apple-macos14 \
  -framework ScreenCaptureKit \
  -framework CoreGraphics \
  -framework CoreImage \
  -framework CoreMedia \
  -framework ImageIO \
  -framework UniformTypeIdentifiers \
  -framework Foundation \
  -framework Vision \
  -framework NaturalLanguage \
  MmShield.swift \
  -o mm-shield

echo "Build succeeded: $(pwd)/mm-shield"
echo "  size: $(du -sh mm-shield | cut -f1)"
