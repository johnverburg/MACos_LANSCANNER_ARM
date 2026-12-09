#!/bin/bash
# Bouwt op Linux een gecomprimeerde HFS+ DMG met de app en een snelkoppeling naar /Applications.
# Gebruik: build/mkdmg.sh <pad/naar/App.app> <uitvoer.dmg>
set -e
APP=$1; OUT=$2
HFS=/tmp/libdmg-hfsplus/build/hfs/hfsplus; DMG=/tmp/libdmg-hfsplus/build/dmg/dmg
VOL="Johnny Bravo LAN Scanner"
STAGE=$(mktemp -d); cp -a "$APP" "$STAGE/"
SIZE=$(( $(du -sm "$STAGE" | cut -f1) * 115 / 100 + 30 ))
IMG=$(mktemp); dd if=/dev/zero of="$IMG" bs=1M count=$SIZE status=none
mkfs.hfsplus -v "$VOL" "$IMG" >/dev/null
"$HFS" "$IMG" --symlinks clone_link --special-modes no addall "$STAGE" >/dev/null 2>&1
"$HFS" "$IMG" symlink "/Applications" "/Applications" >/dev/null 2>&1
rm -f "$OUT"; "$DMG" build "$IMG" "$OUT" >/dev/null 2>&1
rm -rf "$STAGE" "$IMG"
