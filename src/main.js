'use strict';
const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog, powerSaveBlocker } = require('electron');
const log = require('./logger');
const config = require('./config');
const store = require('./store');
const autostart = require('./autostart');
const diagnostics = require('./diagnostics');
const { Agent, testConnection, testReceipt, probePrinter, diagnoseBackend } = require('./agent');

const START_HIDDEN = process.argv.includes('--hidden');

// ── Single instance: a second launch just opens the existing window ──────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let quitting = false;
let retrying = false;
const agent = new Agent();
const printerStatus = {};      // "host:port" → { ok, ms, error, checkedAt }
let lastBackendCheck = null;   // { steps, checkedAt }

const asset = (name) => path.join(__dirname, 'assets', name);

const STATUS_LABEL = {
  idle: 'Not configured',
  connecting: 'Connecting…',
  connected: 'Connected',
  disconnected: 'Disconnected — reconnecting…',
  error: 'Connection error — retrying…',
};

function state() {
  return {
    config: config.load(),
    defaults: { backendUrl: config.DEFAULT_BACKEND_URL },
    status: agent.status,
    statusLabel: STATUS_LABEL[agent.status] || agent.status,
    lastError: agent.lastError,
    recentJobs: store.getHistory('all', 10),
    stats: store.historyStats(),
    queue: store.getQueue(),
    retrying,
    printers: store.getPrinters().map((p) => ({ ...p, check: printerStatus[`${p.host}:${p.port}`] || null })),
    backendCheck: lastBackendCheck,
    autostart: autostart.isEnabled(),
    version: app.getVersion(),
    logFile: log.file,
  };
}

function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', state());
  updateTray();
}

// ── Window ───────────────────────────────────────────────────────────────────
function createWindow() {
  win = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 560,
    minHeight: 520,
    show: false,
    title: 'Commerce Sathi Print Agent',
    icon: asset('icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('close', (e) => {
    // Closing the window keeps the agent running in the tray.
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
}

function showWindow(tab) {
  if (!win || win.isDestroyed()) createWindow();
  const reveal = () => {
    win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
    if (process.platform === 'darwin') app.focus({ steal: true });
    if (typeof tab === 'string') win.webContents.send('tab', tab);
  };
  if (win.webContents.isLoading()) win.once('ready-to-show', reveal); else reveal();
}

// ── Tray ─────────────────────────────────────────────────────────────────────
function trayIcon() {
  const s = agent.status;
  const name = s === 'connected' ? 'connected' : (s === 'idle' ? 'idle' : 'disconnected');
  return nativeImage.createFromPath(asset(`tray-${name}.png`));
}

function updateTray() {
  if (!tray) return;
  const cfg = config.load();
  const failed = store.queueCount();
  tray.setImage(trayIcon());
  tray.setToolTip(`Commerce Sathi Print Agent — ${STATUS_LABEL[agent.status]}${failed ? ` — ${failed} failed job(s)` : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Status: ${STATUS_LABEL[agent.status]}`, enabled: false },
    { label: cfg ? `Store: ${cfg.storeId}` : 'Store: not set', enabled: false },
    { type: 'separator' },
    { label: 'Open Print Agent', click: () => showWindow('status') },
    ...(failed ? [{ label: `⚠ ${failed} failed job(s) — review`, click: () => showWindow('queue') }] : []),
    { label: 'Reconnect', enabled: !!cfg, click: () => agent.restart() },
    { label: 'Export logs for support…', click: () => { showWindow('support'); exportLogs(); } },
    {
      label: 'Start at login',
      type: 'checkbox',
      checked: autostart.isEnabled(),
      click: (item) => { autostart.setEnabled(item.checked); pushState(); },
    },
    { type: 'separator' },
    { label: 'Quit (printing will stop)', click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.on('click', () => showWindow());
  updateTray();
}

// ── Jobs, queue, printers ───────────────────────────────────────────────────
function onJob(j) {
  store.addHistory({ jobId: j.jobId, host: j.host, port: j.port, ok: j.ok, error: j.error, time: j.time, source: j.source });
  if (j.source === 'backend' && j.host && j.host !== '?') store.rememberPrinter(j.host, j.port, 'job');
  if (j.source === 'backend' && !j.ok && j.content) {
    store.enqueue({ jobId: j.jobId, host: j.host, port: j.port, content: j.content, error: j.error, time: j.time });
  }
  if (j.host && j.host !== '?') printerStatus[`${j.host}:${j.port}`] = j.ok
    ? { ok: true, checkedAt: j.time }
    : { ok: false, error: j.error, checkedAt: j.time };
  pushState();
}

async function retryOne(id) {
  const item = store.getQueueItem(id);
  if (!item) return { ok: false, error: 'Job no longer in queue' };
  const r = await agent.print({
    jobId: item.jobId, host: item.host, port: item.port,
    content: Buffer.from(item.contentB64, 'base64'), source: 'retry',
  });
  if (r.ok) store.removeFromQueue(id); else store.markRetryFailed(id, r.error);
  pushState();
  return r;
}

async function retryAll() {
  if (retrying) return { ok: false, error: 'Already retrying' };
  retrying = true; pushState();
  let ok = 0, failed = 0;
  try {
    for (const id of store.queueIds()) {
      const r = await retryOne(id);
      if (r.ok) ok++; else failed++;
    }
  } finally {
    retrying = false; pushState();
  }
  log.info(`Retry all: ${ok} printed, ${failed} still failing`);
  return { ok: failed === 0, printed: ok, failed };
}

async function checkPrinter(host, port) {
  const r = await probePrinter(host, port);
  printerStatus[`${host}:${port}`] = { ...r, checkedAt: Date.now() };
  log.info(`Printer check ${host}:${port} → ${r.ok ? `OK (${r.ms} ms)` : r.error}`);
  return r;
}

async function checkAllPrinters() {
  await Promise.all(store.getPrinters().map((p) => checkPrinter(p.host, p.port)));
  pushState();
}

async function checkBackend() {
  const cfg = config.load();
  const url = cfg ? cfg.backendUrl : config.DEFAULT_BACKEND_URL;
  const steps = await diagnoseBackend(url);
  lastBackendCheck = { url, steps, checkedAt: Date.now() };
  log.info(`Connection check ${url}: ` + steps.map((s) => `${s.name}=${s.ok ? 'OK' : 'FAIL'}`).join(', '));
  pushState();
  return lastBackendCheck;
}

async function exportLogs() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const cfg = config.load();
  const defaultPath = path.join(app.getPath('desktop'), `print-agent-logs-${cfg ? cfg.storeId.slice(0, 8) : 'store'}-${stamp}.zip`);
  const res = await dialog.showSaveDialog(win && win.isVisible() ? win : undefined, {
    title: 'Save support file',
    defaultPath,
    filters: [{ name: 'Zip', extensions: ['zip'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };

  // Fresh connection check so the bundle shows the current network state.
  const backendCheck = await checkBackend().catch(() => null);
  try {
    diagnostics.exportBundle(res.filePath, {
      appVersion: app.getVersion(),
      config: cfg,
      connection: { status: agent.status, lastError: agent.lastError },
      backendCheck,
      printerChecks: printerStatus,
      autostart: autostart.isEnabled(),
    });
    log.info(`Support file exported to ${res.filePath}`);
    shell.showItemInFolder(res.filePath);
    return { ok: true, path: res.filePath };
  } catch (err) {
    log.error(`Export failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// ── IPC ──────────────────────────────────────────────────────────────────────
function registerIpc() {
  ipcMain.handle('state:get', () => state());

  // Setup
  ipcMain.handle('config:save', (_e, cfg) => {
    const v = config.validate(cfg);
    if (!v.ok) return { ok: false, errors: v.errors };
    const saved = config.save(cfg);
    log.info(`Config saved — backend ${saved.backendUrl}, store ${saved.storeId}`);
    if (!autostart.isEnabled()) autostart.setEnabled(true);
    agent.start(saved);
    pushState();
    return { ok: true, warnings: v.warnings };
  });
  ipcMain.handle('connection:test', async (_e, url) => {
    const v = config.validate({ backendUrl: url, storeId: 'x' });
    if (!v.ok) return { ok: false, error: v.errors[0] };
    return testConnection(String(url).trim());
  });

  // Status / connectivity
  ipcMain.handle('agent:reconnect', () => { agent.restart(); return true; });
  ipcMain.handle('backend:check', () => checkBackend());
  ipcMain.handle('autostart:set', (_e, on) => { autostart.setEnabled(!!on); pushState(); return autostart.isEnabled(); });

  // Printing / printers
  ipcMain.handle('print:test', async (_e, { host, port }) => {
    const h = String(host || '').trim();
    const p = Number(port) || 9100;
    if (!h) return { ok: false, error: 'Printer IP is required' };
    const cfg = config.load();
    return agent.print({ jobId: 'test-' + Date.now(), host: h, port: p, content: testReceipt(cfg && cfg.storeId), source: 'test' });
  });
  ipcMain.handle('printer:check', async (_e, { host, port }) => {
    const h = String(host || '').trim();
    if (!h) return { ok: false, error: 'Printer IP is required' };
    const r = await checkPrinter(h, Number(port) || 9100);
    pushState();
    return r;
  });
  ipcMain.handle('printer:checkAll', () => checkAllPrinters());
  ipcMain.handle('printer:add', (_e, { host, port }) => {
    const h = String(host || '').trim();
    if (!h) return { ok: false, error: 'Printer IP is required' };
    store.rememberPrinter(h, Number(port) || 9100, 'manual');
    pushState();
    return { ok: true };
  });
  ipcMain.handle('printer:remove', (_e, { host, port }) => { store.removePrinter(host, port); pushState(); return true; });

  // History
  ipcMain.handle('history:get', (_e, filter) => store.getHistory(filter || 'all', 1000));
  ipcMain.handle('history:clear', () => { store.clearHistory(); log.info('Job history cleared'); pushState(); return true; });

  // Failed queue (manual retry only)
  ipcMain.handle('queue:retry', (_e, id) => retryOne(id));
  ipcMain.handle('queue:retryAll', () => retryAll());
  ipcMain.handle('queue:remove', (_e, id) => { store.removeFromQueue(id); pushState(); return true; });
  ipcMain.handle('queue:clear', () => { store.clearQueue(); log.info('Failed-job queue cleared'); pushState(); return true; });

  // Logs / support
  ipcMain.handle('log:tail', () => log.tail(400));
  ipcMain.handle('log:open', () => shell.openPath(log.file));
  ipcMain.handle('log:clear', () => { log.clear(); log.info('Log cleared by user'); return true; });
  ipcMain.handle('log:export', () => exportLogs());

  ipcMain.handle('window:hide', () => win && win.hide());
}

// ── App lifecycle ────────────────────────────────────────────────────────────
app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow()); // macOS: clicking the app in Finder/Launchpad
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in the tray */ });

app.whenReady().then(() => {
  const dataDir = app.getPath('userData');
  log.init(dataDir);
  config.init(dataDir);
  store.init(dataDir);
  log.info(`Starting v${app.getVersion()} on ${process.platform} (hidden=${START_HIDDEN})`);

  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  // Linux: rewrite the autostart entry so upgrades pick up the current launch command.
  if (process.platform === 'linux' && autostart.isEnabled()) autostart.setEnabled(true);
  powerSaveBlocker.start('prevent-app-suspension');

  agent.on('status', pushState);
  agent.on('job', onJob);

  registerIpc();
  createTray();
  createWindow();

  const cfg = config.load();
  if (cfg) {
    agent.start(cfg);
    if (!START_HIDDEN) showWindow();
  } else {
    // First run: always show the setup form.
    showWindow();
  }
});

process.on('uncaughtException', (err) => log.error(`Uncaught: ${err.stack || err}`));
process.on('unhandledRejection', (err) => log.error(`Unhandled rejection: ${err && err.stack || err}`));
