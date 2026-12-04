'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agent', {
  getState: () => ipcRenderer.invoke('state:get'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),
  testConnection: (url) => ipcRenderer.invoke('connection:test', url),
  testPrint: (host, port) => ipcRenderer.invoke('print:test', { host, port }),
  reconnect: () => ipcRenderer.invoke('agent:reconnect'),
  setAutostart: (on) => ipcRenderer.invoke('autostart:set', on),
  openLog: () => ipcRenderer.invoke('log:open'),
  hide: () => ipcRenderer.invoke('window:hide'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
});
