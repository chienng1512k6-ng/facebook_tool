const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const listener = (_event, value) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  pickImages: () => ipcRenderer.invoke('images:pick'),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  startLogin: () => ipcRenderer.invoke('login:start'),
  runPost: (payload) => ipcRenderer.invoke('post:run', payload),
  validateGroup: url => ipcRenderer.invoke('group:validate', url),
  browserState: () => ipcRenderer.invoke('browser:get'),
  onBrowserState: cb => subscribe('browser:state', cb),
  onProgress: cb => subscribe('progress', cb),
});
