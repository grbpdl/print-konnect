'use strict';
const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, powerSaveBlocker } = require('electron');
const log = require('./logger');
const config = require('./config');
const autostart = require('./autostart');
const { Agent, testConnection, testReceipt } = require('./agent');

const START_HIDDEN = process.argv.includes('--hidden');
const MAX_JOBS = 50;

// ── Single instance: a second launch just opens the existing window ──────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let quitting = false;
const agent = new Agent();
const jobs = [];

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
    jobs,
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
    width: 560,
    height: 640,
    minWidth: 460,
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

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  const reveal = () => {
    win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
    if (process.platform === 'darwin') app.focus({ steal: true });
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
  tray.setImage(trayIcon());
  tray.setToolTip(`Commerce Sathi Print Agent — ${STATUS_LABEL[agent.status]}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Status: ${STATUS_LABEL[agent.status]}`, enabled: false },
    { label: cfg ? `Store: ${cfg.storeId}` : 'Store: not set', enabled: false },
    { type: 'separator' },
    { label: 'Open Settings / Status', click: showWindow },
    { label: 'Reconnect', enabled: !!cfg, click: () => agent.restart() },
    { label: 'Open Log File', click: () => shell.openPath(log.file) },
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
  tray.on('click', showWindow);
  updateTray();
}

// ── IPC ──────────────────────────────────────────────────────────────────────
function registerIpc() {
  ipcMain.handle('state:get', () => state());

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

  ipcMain.handle('print:test', async (_e, { host, port }) => {
    const h = String(host || '').trim();
    const p = Number(port) || 9100;
    if (!h) return { ok: false, error: 'Printer IP is required' };
    const cfg = config.load();
    return agent.print({ jobId: 'test-' + Date.now(), host: h, port: p, content: testReceipt(cfg && cfg.storeId) });
  });

  ipcMain.handle('agent:reconnect', () => { agent.restart(); return true; });
  ipcMain.handle('autostart:set', (_e, on) => { autostart.setEnabled(!!on); pushState(); return autostart.isEnabled(); });
  ipcMain.handle('log:open', () => shell.openPath(log.file));
  ipcMain.handle('window:hide', () => win && win.hide());
}

// ── App lifecycle ────────────────────────────────────────────────────────────
app.on('second-instance', showWindow);
app.on('activate', showWindow); // macOS: clicking the app in Finder/Launchpad
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in the tray */ });

app.whenReady().then(() => {
  const dataDir = app.getPath('userData');
  log.init(dataDir);
  config.init(dataDir);
  log.info(`Starting v${app.getVersion()} on ${process.platform} (hidden=${START_HIDDEN})`);

  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  powerSaveBlocker.start('prevent-app-suspension');

  agent.on('status', pushState);
  agent.on('job', (j) => {
    jobs.unshift(j);
    if (jobs.length > MAX_JOBS) jobs.length = MAX_JOBS;
    pushState();
  });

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
