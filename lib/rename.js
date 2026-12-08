'use strict';
// Moving from the old name "Johnny Bravo LAN Scanner" (up to 1.3.0) to "stack42 LAN Scanner" (1.4.0).
//
// 1. The update button in 1.3.0 installs a new version under the folder name it already had, so an
//    updated app can sit in /Applications as "Johnny Bravo LAN Scanner.app". On start, 1.4.0 renames
//    its own bundle to "stack42 LAN Scanner.app" and restarts from there.
// 2. Settings (the chosen language) live in ~/Library/Application Support/<app name>. On first start
//    under the new name, the old folder is copied so nothing is lost.
const fs = require('fs');
const path = require('path');

const OLD_NAME = 'Johnny Bravo LAN Scanner';
const NEW_NAME = 'stack42 LAN Scanner';

/**
 * If this process runs from ".../Johnny Bravo LAN Scanner.app", renames that bundle to
 * ".../stack42 LAN Scanner.app" and returns the executable path to restart from.
 * Returns null when there is nothing to do or the rename isn't possible (then the app just runs as is).
 */
function renameLegacyBundle(execPath, fsImpl = fs) {
  const marker = `/${OLD_NAME}.app/Contents/MacOS/`;
  const i = execPath.indexOf(marker);
  if (i < 0) return null;
  const from = execPath.slice(0, i + marker.length - '/Contents/MacOS/'.length);
  const to = path.join(path.dirname(from), `${NEW_NAME}.app`);
  const exec = path.join(to, 'Contents', 'MacOS', NEW_NAME);
  try {
    // Only when the bundle really is the new version (its executable carries the new name) and the
    // new name is still free; never overwrite another copy.
    if (!fsImpl.existsSync(path.join(from, 'Contents', 'MacOS', NEW_NAME))) return null;
    if (fsImpl.existsSync(to)) return null;
    fsImpl.renameSync(from, to);
  } catch (_) {
    return null;
  }
  return { from, to, exec };
}

/** Copies the old settings folder to the new one the first time the app starts under the new name. */
function migrateUserData(appDataDir, newUserDataDir, fsImpl = fs) {
  const oldDir = path.join(appDataDir, OLD_NAME);
  try {
    if (fsImpl.existsSync(newUserDataDir) || !fsImpl.existsSync(oldDir)) return false;
    fsImpl.cpSync(oldDir, newUserDataDir, { recursive: true, errorOnExist: false });
    // Chromium lock files belong to the old process; don't carry them over.
    for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      try { fsImpl.rmSync(path.join(newUserDataDir, f), { force: true }); } catch (_) {}
    }
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { OLD_NAME, NEW_NAME, renameLegacyBundle, migrateUserData };
