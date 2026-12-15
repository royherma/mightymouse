#!/usr/bin/env bash
# build.sh — compile SkydiveSend.swift into a standalone binary.
#
# Usage:
#   cd native/skydive-send && bash build.sh
#
# Output: ./skydive-send  (a standalone Mach-O executable)
#
# Packaging note: before shipping in a packaged release, code-sign +
# notarize this binary and add native/skydive-send to electron-builder's
# extraResources, same as the other native helpers.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Compiling SkydiveSend.swift..."
swiftc \
  -O \
  -target arm64-apple-macos12 \
  -framework AppKit \
  -framework Foundation \
  SkydiveSend.swift \
  -o skydive-send

echo "Build succeeded: $(pwd)/skydive-send"
echo "  size: $(du -sh skydive-send | cut -f1)"
