#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Compiling CursorBoost.swift..."
swiftc \
  -O \
  -target arm64-apple-macos12 \
  -framework Cocoa \
  CursorBoost.swift \
  -o cursor-boost

echo "Build succeeded: $(pwd)/cursor-boost"
echo "  size: $(du -sh cursor-boost | cut -f1)"
