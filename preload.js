'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jb', {
  netInfo: () => ipcRenderer.invoke('net:info'),
  meta: () => ipcRenderer.invoke('meta'),
  startScan: (subnets) => ipcRenderer.invoke('scan:start', subnets),
  startPorts: (opts) => ipcRenderer.invoke('ports:start', opts),
  stop: () => ipcRenderer.invoke('stop'),
  setLanguage: (lang) => ipcRenderer.invoke('lang:set', lang),
  updatePrompt: () => ipcRenderer.invoke('update:prompt'),
  onEvent: (cb) => ipcRenderer.on('evt', (_e, data) => cb(data)),
});
