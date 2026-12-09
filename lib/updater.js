'use strict';
// Looks for a newer release of this app on GitHub and installs it in place.
//
// Electron's own autoUpdater needs an Apple-signed app; this works with ad-hoc signed builds too:
//   1. GitHub API (public, read-only): newest release with a "Johnny-Bravo-LAN-Scanner-<x.y.z>-arm64.dmg[.zip]"
//      asset (the 1.4.0 name "stack42-LAN-Scanner-…" is still accepted).
//   2. Download, then check the SHA-256 GitHub publishes for the asset ("digest"), or SHA256SUMS.txt.
//   3. Unpack (ditto), mount the DMG read-only (hdiutil), copy the .app out, verify its code signature.
//   4. A small detached script waits for this app to quit, swaps the bundle and starts the new version.
// Files downloaded by the app itself get no quarantine flag, so the new version opens without a prompt.
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const REPO = 'johnverburg/MACos_LANSCANNER_ARM';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const ASSET_RE = /^(stack42|Johnny-Bravo)-LAN-Scanner-(\d+)\.(\d+)\.(\d+)-arm64\.dmg(\.zip)?$/i;

function cmpVersion(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  return 0;
}

function get(url, { userAgent, json = false, file = null, onProgress = null, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': userAgent || 'JohnnyBravoLanScanner', Accept: json ? 'application/vnd.github+json' : 'application/octet-stream' },
      timeout: 30000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects > 5) return reject(new Error('Too many redirects'));
        return resolve(get(new URL(res.headers.location, url).toString(), { userAgent, json, file, onProgress, redirects: redirects + 1 }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} for ${url}`)); }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let done = 0;
      if (file) {
        const out = fs.createWriteStream(file);
        res.on('data', (c) => { done += c.length; if (onProgress) onProgress(done, total); });
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve(file)));
        out.on('error', reject);
        res.on('error', reject);
      } else {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          try { resolve(json ? JSON.parse(buf.toString('utf8')) : buf); } catch (e) { reject(e); }
        });
        res.on('error', reject);
      }
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
  });
}

/** Picks the installable asset and its version from a GitHub release object. */
function parseRelease(rel) {
  if (!rel || rel.draft || rel.prerelease || !Array.isArray(rel.assets)) return null;
  let best = null;
  for (const a of rel.assets) {
    const m = ASSET_RE.exec(a.name || '');
    if (!m) continue;
    const version = `${+m[2]}.${+m[3]}.${+m[4]}`;
    // Same version: prefer a plain .dmg over a .dmg.zip, then the current name over the 1.4.0 one.
    const rank = (m[5] ? 0 : 2) + (/^Johnny-Bravo/i.test(m[1]) ? 1 : 0);
    if (!best || cmpVersion(version, best.version) > 0 || (version === best.version && rank > best.rank)) {
      best = { version, rank, asset: { name: a.name, url: a.browser_download_url, size: a.size, digest: a.digest || null } };
    }
  }
  if (!best) return null;
  delete best.rank;
  const sums = rel.assets.find((a) => /^SHA256SUMS(\.txt)?$/i.test(a.name || ''));
  return {
    ...best,
    tag: rel.tag_name,
    notes: rel.body || '',
    page: rel.html_url,
    sumsUrl: sums ? sums.browser_download_url : null,
  };
}

async function checkLatest(currentVersion) {
  const rel = await get(API, { json: true, userAgent: `JohnnyBravoLanScanner/${currentVersion}` });
  const info = parseRelease(rel);
  if (!info) return { available: false, current: currentVersion };
  return { available: cmpVersion(info.version, currentVersion) > 0, current: currentVersion, ...info };
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.message = `${cmd} ${args.join(' ')}: ${(stderr || err.message).toString().trim()}`; return reject(err); }
      resolve(stdout.toString());
    });
  });
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/** The .app bundle this process runs from, or null when running unpackaged (npm start). */
function currentBundle(execPath = process.execPath) {
  const i = execPath.indexOf('.app/Contents/MacOS/');
  return i < 0 ? null : execPath.slice(0, i + 4);
}

/**
 * Downloads, verifies and stages the update, then starts a script that swaps the app once it has
 * quit. Returns { ok: true } (caller quits the app) or { ok: false, manual: true } when the app
 * can't replace itself (e.g. no write access to /Applications).
 */
async function downloadAndInstall(info, { userAgent, onProgress, onStage } = {}) {
  const target = currentBundle();
  if (!target) throw Object.assign(new Error('not_packaged'), { code: 'not_packaged' });
  try { fs.accessSync(path.dirname(target), fs.constants.W_OK); fs.accessSync(target, fs.constants.W_OK); }
  catch (_) { return { ok: false, manual: true }; }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jb-lanscanner-update-'));
  const file = path.join(work, info.asset.name);
  onStage && onStage('download');
  await get(info.asset.url, { file, userAgent, onProgress });

  onStage && onStage('verify');
  const actual = await sha256(file);
  let expected = null;
  if (info.asset.digest && /^sha256:/i.test(info.asset.digest)) expected = info.asset.digest.slice(7).toLowerCase();
  else if (info.sumsUrl) {
    const text = (await get(info.sumsUrl, { userAgent })).toString('utf8');
    const line = text.split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find((p) => p[1] === info.asset.name);
    if (line) expected = line[0].toLowerCase();
  }
  if (!expected) throw Object.assign(new Error('no_checksum'), { code: 'no_checksum' });
  if (actual !== expected) throw Object.assign(new Error('bad_checksum'), { code: 'bad_checksum' });

  onStage && onStage('unpack');
  let dmg = file;
  if (/\.zip$/i.test(file)) {
    const out = path.join(work, 'unzipped');
    fs.mkdirSync(out);
    await run('/usr/bin/ditto', ['-x', '-k', file, out]);
    dmg = findFile(out, (n) => /\.dmg$/i.test(n));
    if (!dmg) throw Object.assign(new Error('no_dmg'), { code: 'no_dmg' });
  }
  const mnt = path.join(work, 'mnt');
  fs.mkdirSync(mnt);
  await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, dmg]);
  const staged = path.join(work, path.basename(target));
  try {
    const app = fs.readdirSync(mnt).find((n) => /\.app$/i.test(n));
    if (!app) throw Object.assign(new Error('no_app'), { code: 'no_app' });
    await run('/usr/bin/ditto', [path.join(mnt, app), staged]);
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mnt, '-force']).catch(() => {});
  }
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
  await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', staged]).catch(() => {});

  onStage && onStage('install');
  const script = path.join(work, 'swap.sh');
  fs.writeFileSync(script, [
    '#!/bin/bash',
    `PID=${process.pid}`,
    `TARGET=${shq(target)}`,
    `STAGED=${shq(staged)}`,
    'for i in $(seq 1 120); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done',
    'OLD="$TARGET.old-$$"',
    'if mv "$TARGET" "$OLD"; then',
    '  if /usr/bin/ditto "$STAGED" "$TARGET"; then rm -rf "$OLD"; else rm -rf "$TARGET"; mv "$OLD" "$TARGET"; fi',
    'fi',
    '/usr/bin/open "$TARGET"',
    `rm -rf ${shq(work)}`,
    '',
  ].join('\n'), { mode: 0o755 });
  spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
  return { ok: true };
}

function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function findFile(dir, pred) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.statSync(p);
    if (st.isFile() && pred(n)) return p;
    if (st.isDirectory() && !/\.app$/i.test(n)) { const r = findFile(p, pred); if (r) return r; }
  }
  return null;
}

module.exports = { REPO, checkLatest, downloadAndInstall, parseRelease, cmpVersion, currentBundle };
