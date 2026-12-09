#!/bin/bash
# Builds Johnny Bravo LAN Scanner on this Mac (Apple Silicon) and installs it in /Applications.
#
# - If a "Developer ID Application" certificate is in your keychain, the app is signed with it.
#   If notarization credentials are also set in the environment (see README), Apple notarizes it
#   too, so the DMG opens on any Mac without a warning.
# - Without a certificate the app is ad-hoc signed. Because it is built on this Mac, it gets no
#   quarantine flag and starts here without a Gatekeeper prompt.
set -euo pipefail
cd "$(dirname "$0")"

if [ "$(uname -m)" != "arm64" ]; then
  echo "This script is meant for a Mac with Apple Silicon (M-series chip)."; exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is missing. Install it with 'brew install node' or from https://nodejs.org, then run this script again."
  exit 1
fi

echo "==> Installing dependencies"
npm ci --no-audit --no-fund

echo "==> Running tests"
npm test

if security find-identity -v -p codesigning 2>/dev/null | grep -q "Developer ID Application"; then
  echo "==> Developer ID certificate found: signing the app with it"
else
  echo "==> No Developer ID certificate found: ad-hoc signing the app (fine for this Mac)"
  export CSC_IDENTITY_AUTO_DISCOVERY=false
fi

echo "==> Building app and DMG"
npm run dist:mac

APP="release/mac-arm64/Johnny Bravo LAN Scanner.app"
echo "==> Verifying signature"
codesign --verify --deep --strict --verbose=2 "$APP"

echo "==> Installing in /Applications"
osascript -e 'quit app "Johnny Bravo LAN Scanner"' >/dev/null 2>&1 || true
# Version 1.4.0 was called "stack42 LAN Scanner"; remove that copy as well.
osascript -e 'quit app "stack42 LAN Scanner"' >/dev/null 2>&1 || true
rm -rf "/Applications/stack42 LAN Scanner.app"
rm -rf "/Applications/Johnny Bravo LAN Scanner.app"
ditto "$APP" "/Applications/Johnny Bravo LAN Scanner.app"

echo
echo "Done. The DMG for other Macs is in: $(pwd)/release"
open "/Applications/Johnny Bravo LAN Scanner.app"
