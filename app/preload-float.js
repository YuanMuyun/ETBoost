const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fw', {
  close: () => ipcRenderer.send('float:close'),
  state: () => ipcRenderer.invoke('app:floatState'),
});