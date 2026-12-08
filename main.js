'use strict';
const { app, BrowserWindow, ipcMain, nativeTheme, Menu, dialog, shell } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const { getNetworkInfo } = require('./lib/netinfo');
const { parseTargets, parsePorts } = require('./lib/netutil');
const { HostScan } = require('./lib/hostscan');
const { PortScan, COMMON_PORTS } = require('./lib/portscan');
const updater = require('./lib/updater');
const rename = require('./lib/rename');

app.setName(rename.NEW_NAME);

// Coming from "Johnny Bravo LAN Scanner" (1.3.0 and older): rename our own bundle and restart from it,
// or, if that isn't needed, carry the old settings over before Chromium opens its profile.
const moved = rename.renameLegacyBundle(process.execPath);
if (moved) {
  spawn('/usr/bin/open', ['-n', moved.to], { detached: true, stdio: 'ignore' }).unref();
  app.exit(0);
} else {
  rename.migrateUserData(app.getPath('appData'), app.getPath('userData'));
}
nativeTheme.themeSource = 'system'; // licht/donker volgt de systeeminstelling

let win = null;
let hostScan = null;
let portScan = null;
let netInfo = null;

function send(type, data) {
  if (win && !win.isDestroyed()) win.webContents.send('evt', { type, ...data });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 820,
    minWidth: 900,
    minHeight: 520,
    show: false,
    title: rename.NEW_NAME,
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1f' : '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => {
    stopAll();
    win = null;
  });
}

function stopAll() {
  if (hostScan) hostScan.stop();
  if (portScan) portScan.stop();
}

ipcMain.handle('net:info', async () => {
  netInfo = await getNetworkInfo();
  return netInfo;
});

ipcMain.handle('scan:start', async (_e, subnetText) => {
  if (hostScan || portScan) return { ok: false, code: 'busy' };
  let targets;
  try {
    targets = parseTargets(subnetText);
  } catch (err) {
    return { ok: false, code: err.code || 'unknown', params: err.params || {}, error: err.message };
  }
  netInfo = await getNetworkInfo();
  const scan = new HostScan({ ...targets, iface: netInfo && netInfo.ok ? netInfo : null });
  hostScan = scan;
  scan.on('host', (host) => send('host', { host }));
  scan.on('progress', (p) => send('scan:progress', p));
  scan.on('phase', (phase) => send('scan:phase', { phase }));
  scan
    .run()
    .then((res) => send('scan:done', res))
    .catch((err) => send('scan:done', { aborted: true, error: String((err && err.message) || err) }))
    .finally(() => {
      if (hostScan === scan) hostScan = null;
    });
  return { ok: true, total: targets.total };
});

ipcMain.handle('ports:start', async (_e, { ips, mode, custom }) => {
  if (hostScan || portScan) return { ok: false, code: 'busy' };
  if (!Array.isArray(ips) || !ips.length) return { ok: false, code: 'no_hosts' };
  let ports;
  try {
    if (mode === 'all') ports = null;
    else if (mode === 'custom') ports = parsePorts(custom);
    else ports = COMMON_PORTS;
  } catch (err) {
    return { ok: false, code: err.code || 'unknown', params: err.params || {}, error: err.message };
  }
  const hosts = ips.filter((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip));
  const scan = new PortScan({ hosts, ports });
  portScan = scan;
  scan.on('hostStart', (d) => send('ports:hostStart', d));
  scan.on('hostDone', (d) => send('ports:hostDone', d));
  scan.on('open', (d) => send('ports:open', d));
  scan.on('progress', (p) => send('ports:progress', p));
  scan
    .run()
    .then((res) => send('ports:done', res))
    .catch((err) => send('ports:done', { aborted: true, error: String((err && err.message) || err) }))
    .finally(() => {
      if (portScan === scan) portScan = null;
    });
  return { ok: true, total: scan.total, portCount: scan.portCount, hostCount: hosts.length };
});

ipcMain.handle('stop', async () => {
  stopAll();
  return { ok: true };
});

/* ---------- menubalk in de gekozen taal ---------- */
const MENU = {
  nl: { about: 'Over', hide: 'Verberg', hideOthers: 'Verberg andere', showAll: 'Toon alles', quit: 'Stop', edit: 'Wijzig', undo: 'Herstel', redo: 'Opnieuw', cut: 'Knip', copy: 'Kopieer', paste: 'Plak', selectAll: 'Selecteer alles', window: 'Venster', minimize: 'Minimaliseer', close: 'Sluit venster' },
  en: { about: 'About', hide: 'Hide', hideOthers: 'Hide Others', showAll: 'Show All', quit: 'Quit', edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All', window: 'Window', minimize: 'Minimize', close: 'Close Window' },
  de: { about: 'Über', hide: '%s ausblenden', hideOthers: 'Andere ausblenden', showAll: 'Alle einblenden', quit: '%s beenden', edit: 'Bearbeiten', undo: 'Widerrufen', redo: 'Wiederholen', cut: 'Ausschneiden', copy: 'Kopieren', paste: 'Einsetzen', selectAll: 'Alles auswählen', window: 'Fenster', minimize: 'Im Dock ablegen', close: 'Fenster schließen' },
};

/* ---------- updates (GitHub releases) ---------- */
const UPD = {
  nl: { menu: 'Zoek naar updates…', title: 'Update', available: 'Versie {v} is beschikbaar', current: 'Je hebt versie {c}.', install: 'Installeren', later: 'Later', notes: 'Wat is er nieuw', latest: 'Je hebt de nieuwste versie ({c}).', failed: 'Zoeken naar updates is mislukt.', installFailed: 'De update is niet geïnstalleerd.', manual: 'Het programma kan zichzelf niet bijwerken (geen schrijfrechten in de map met de app). De downloadpagina wordt geopend.', notPackaged: 'Bijwerken werkt alleen in de geïnstalleerde app.', noChecksum: 'Bij deze release staat geen controlegetal; de update wordt niet geïnstalleerd.', badChecksum: 'Het gedownloade bestand klopt niet met het controlegetal; de update wordt niet geïnstalleerd.', busy: 'Stop eerst de scan.', detail: 'De app downloadt de nieuwe versie, controleert die (SHA-256 en codesignatuur) en start daarna opnieuw.' },
  en: { menu: 'Check for Updates…', title: 'Update', available: 'Version {v} is available', current: 'You have version {c}.', install: 'Install', later: 'Later', notes: 'What’s new', latest: 'You have the latest version ({c}).', failed: 'Checking for updates failed.', installFailed: 'The update was not installed.', manual: 'The app cannot update itself (no write access to the folder it is in). The download page will open.', notPackaged: 'Updating only works in the installed app.', noChecksum: 'This release has no checksum; the update is not installed.', badChecksum: 'The downloaded file does not match its checksum; the update is not installed.', busy: 'Stop the scan first.', detail: 'The app downloads the new version, verifies it (SHA-256 and code signature) and then restarts.' },
  de: { menu: 'Nach Updates suchen…', title: 'Update', available: 'Version {v} ist verfügbar', current: 'Du hast Version {c}.', install: 'Installieren', later: 'Später', notes: 'Neuigkeiten', latest: 'Du hast die neueste Version ({c}).', failed: 'Die Suche nach Updates ist fehlgeschlagen.', installFailed: 'Das Update wurde nicht installiert.', manual: 'Die App kann sich nicht selbst aktualisieren (keine Schreibrechte im Ordner der App). Die Downloadseite wird geöffnet.', notPackaged: 'Aktualisieren geht nur in der installierten App.', noChecksum: 'Diese Version hat keine Prüfsumme; das Update wird nicht installiert.', badChecksum: 'Die heruntergeladene Datei passt nicht zur Prüfsumme; das Update wird nicht installiert.', busy: 'Beende zuerst den Scan.', detail: 'Die App lädt die neue Version herunter, prüft sie (SHA-256 und Codesignatur) und startet dann neu.' },
};
let lang = 'en';
let pendingUpdate = null;
let installing = false;
const u = (k, p = {}) => String((UPD[lang] || UPD.en)[k]).replace(/\{(\w)\}/g, (_, x) => (x in p ? p[x] : ''));
const userAgent = () => `stack42LanScanner/${app.getVersion()}`;

async function checkForUpdates(manual) {
  let info;
  try {
    info = await updater.checkLatest(app.getVersion());
  } catch (err) {
    if (manual && win) dialog.showMessageBox(win, { type: 'warning', message: u('failed'), detail: String(err.message || err) });
    return;
  }
  if (info.available) {
    pendingUpdate = info;
    send('update:available', { version: info.version });
    if (manual) promptUpdate();
  } else if (manual && win) {
    dialog.showMessageBox(win, { type: 'info', message: u('latest', { c: app.getVersion() }) });
  }
}

async function promptUpdate() {
  const info = pendingUpdate;
  if (!info || !win || installing) return;
  const notes = (info.notes || '').replace(/\*\*/g, '').trim();
  const { response } = await dialog.showMessageBox(win, {
    type: 'info',
    message: u('available', { v: info.version }),
    detail: `${u('current', { c: app.getVersion() })}\n\n${notes ? notes.slice(0, 1500) + '\n\n' : ''}${u('detail')}`,
    buttons: [u('install'), u('later'), u('notes')],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 2) { shell.openExternal(info.page); return; }
  if (response !== 0) return;
  if (hostScan || portScan) { dialog.showMessageBox(win, { type: 'warning', message: u('busy') }); return; }
  installing = true;
  try {
    const res = await updater.downloadAndInstall(info, {
      userAgent: userAgent(),
      onStage: (stage) => send('update:progress', { stage }),
      onProgress: (done, total) => send('update:progress', { stage: 'download', done, total }),
    });
    if (res.ok) { app.quit(); return; }
    await dialog.showMessageBox(win, { type: 'info', message: u('manual') });
    shell.openExternal(info.page);
  } catch (err) {
    const key = { not_packaged: 'notPackaged', no_checksum: 'noChecksum', bad_checksum: 'badChecksum' }[err.code];
    send('update:progress', { stage: 'failed' });
    dialog.showMessageBox(win, { type: 'warning', message: u('installFailed'), detail: key ? u(key) : String(err.message || err) });
  } finally {
    installing = false;
  }
}

ipcMain.handle('update:prompt', async () => { promptUpdate(); return { ok: true }; });

function buildMenu(newLang) {
  lang = ['nl', 'en', 'de'].includes(newLang) ? newLang : 'en';
  const m = MENU[lang] || MENU.en;
  const name = app.getName();
  const withName = (label) => (label.includes('%s') ? label.replace('%s', name) : `${label} ${name}`);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: name,
        submenu: [
          { role: 'about', label: withName(m.about) },
          { label: (UPD[lang] || UPD.en).menu, click: () => checkForUpdates(true) },
          { type: 'separator' },
          { role: 'hide', label: withName(m.hide) },
          { role: 'hideOthers', label: m.hideOthers },
          { role: 'unhide', label: m.showAll },
          { type: 'separator' },
          { role: 'quit', label: withName(m.quit) },
        ],
      },
      {
        label: m.edit,
        submenu: [
          { role: 'undo', label: m.undo },
          { role: 'redo', label: m.redo },
          { type: 'separator' },
          { role: 'cut', label: m.cut },
          { role: 'copy', label: m.copy },
          { role: 'paste', label: m.paste },
          { role: 'selectAll', label: m.selectAll },
        ],
      },
      {
        label: m.window,
        submenu: [
          { role: 'minimize', label: m.minimize },
          { role: 'close', label: m.close },
        ],
      },
    ])
  );
}

ipcMain.handle('lang:set', async (_e, lang) => {
  buildMenu(['nl', 'en', 'de'].includes(lang) ? lang : 'en');
  return { ok: true };
});

ipcMain.handle('meta', async () => ({ commonPortCount: COMMON_PORTS.length, version: app.getVersion() }));

app.whenReady().then(() => {
  if (moved) return; // this process is about to exit; the renamed app starts on its own
  createWindow();
  buildMenu(lang);
  // quietly look for a newer release a few seconds after start (only in the installed app)
  if (updater.currentBundle()) setTimeout(() => checkForUpdates(false), 4000);
  if (process.env.JB_SMOKE) {
    try {
      require('./smoke')(win);
    } catch (_) {}
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopAll();
  app.quit();
});
