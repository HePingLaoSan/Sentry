#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_DIR="$ROOT_DIR/.build/app"
APP_DIR="$BUILD_DIR/Sentry.app"

swift build --package-path "$ROOT_DIR" -c release
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"
cp "$ROOT_DIR/.build/arm64-apple-macosx/release/Sentry" "$APP_DIR/Contents/MacOS/Sentry"
cp "$ROOT_DIR/Sources/Sentry/Resources/Info.plist" "$APP_DIR/Contents/Info.plist"
chmod +x "$APP_DIR/Contents/MacOS/Sentry"

/usr/bin/codesign --force --deep --sign - "$APP_DIR" >/dev/null
printf 'Built %s\n' "$APP_DIR"
