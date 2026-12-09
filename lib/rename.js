'use strict';
// App names over time: "Johnny Bravo LAN Scanner" (up to 1.3.0), "stack42 LAN Scanner" (1.4.0),
// and "Johnny Bravo LAN Scanner" again from 1.4.1.
//
// 1. The update button installs a new version under the folder name the old one had, so an updated
//    app can sit in /Applications as "stack42 LAN Scanner.app". On start, the app renames its own
//    bundle to the current name and restarts from there.
// 2. Settings (the chosen language) live in ~/Library/Application Support/<app name>. If the folder
//    of a former name holds newer settings, they are copied over so nothing is lost.
const fs = require('fs');
const path = require('path');

const NAME = 'Johnny Bravo LAN Scanner';
const FORMER_NAMES = ['stack42 LAN Scanner'];

/**
 * If this process runs from ".../<former name>.app", renames that bundle to ".../<NAME>.app" and
 * returns where to restart from. Returns null when there is nothing to do or the rename isn't
 * possible (then the app just runs as is).
 */
function renameLegacyBundle(execPath, fsImpl = fs) {
  for (const former of FORMER_NAMES) {
    const marker = `/${former}.app/Contents/MacOS/`;
    const i = execPath.indexOf(marker);
    if (i < 0) continue;
    const from = execPath.slice(0, i + marker.length - '/Contents/MacOS/'.length);
    const to = path.join(path.dirname(from), `${NAME}.app`);
    const exec = path.join(to, 'Contents', 'MacOS', NAME);
    try {
      // Only when the bundle really is a version with the current name (its executable carries it)
      // and the target name is still free; never overwrite another copy.
      if (!fsImpl.existsSync(path.join(from, 'Contents', 'MacOS', NAME))) return null;
      if (fsImpl.existsSync(to)) return null;
      fsImpl.renameSync(from, to);
    } catch (_) {
      return null;
    }
    return { from, to, exec };
  }
  return null;
}

function mtime(p, fsImpl) {
  try {
    return fsImpl.statSync(p).mtimeMs;
  } catch (_) {
    return -1;
  }
}

/**
 * Carries settings over from a former name's folder: the whole folder when ours doesn't exist yet,
 * otherwise only "Local Storage" (where the language lives) when the former one is newer.
 */
function migrateUserData(appDataDir, userDataDir, fsImpl = fs) {
  let changed = false;
  for (const former of FORMER_NAMES) {
    const oldDir = path.join(appDataDir, former);
    try {
      if (!fsImpl.existsSync(oldDir)) continue;
      if (!fsImpl.existsSync(userDataDir)) {
        fsImpl.cpSync(oldDir, userDataDir, { recursive: true });
        // Chromium lock files belong to the old process; don't carry them over.
        for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
          try { fsImpl.rmSync(path.join(userDataDir, f), { force: true }); } catch (_) {}
        }
        changed = true;
        continue;
      }
      const src = path.join(oldDir, 'Local Storage');
      const dst = path.join(userDataDir, 'Local Storage');
      if (fsImpl.existsSync(src) && mtime(src, fsImpl) > mtime(dst, fsImpl)) {
        fsImpl.rmSync(dst, { recursive: true, force: true });
        fsImpl.cpSync(src, dst, { recursive: true });
        changed = true;
      }
    } catch (_) {}
  }
  return changed;
}

module.exports = { NAME, FORMER_NAMES, renameLegacyBundle, migrateUserData };
