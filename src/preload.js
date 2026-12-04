'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (arg) => ipcRenderer.invoke(ch, arg);

contextBridge.exposeInMainWorld('agent', {
  // state
  getState: call('state:get'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  onTab: (cb) => ipcRenderer.on('tab', (_e, t) => cb(t)),

  // setup / connection
  saveConfig: call('config:save'),
  testConnection: call('connection:test'),
  reconnect: call('agent:reconnect'),
  checkBackend: call('backend:check'),
  setAutostart: call('autostart:set'),

  // printing / printers
  testPrint: (host, port) => ipcRenderer.invoke('print:test', { host, port }),
  checkPrinter: (host, port) => ipcRenderer.invoke('printer:check', { host, port }),
  checkAllPrinters: call('printer:checkAll'),
  addPrinter: (host, port) => ipcRenderer.invoke('printer:add', { host, port }),
  removePrinter: (host, port) => ipcRenderer.invoke('printer:remove', { host, port }),

  // history
  getHistory: call('history:get'),
  clearHistory: call('history:clear'),

  // failed queue
  retryJob: call('queue:retry'),
  retryAll: call('queue:retryAll'),
  removeJob: call('queue:remove'),
  clearQueue: call('queue:clear'),

  // logs / support
  tailLog: call('log:tail'),
  openLog: call('log:open'),
  clearLog: call('log:clear'),
  exportLogs: call('log:export'),

  hide: call('window:hide'),
});
