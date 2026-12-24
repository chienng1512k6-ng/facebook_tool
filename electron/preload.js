const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel, cb) {
  const listener = (_event, value) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  getDroppedImagePath: file => webUtils.getPathForFile(file),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  listImages: () => ipcRenderer.invoke('images:list'),
  addImages: paths => ipcRenderer.invoke('images:add', paths),
  orderImages: (ids, before) => ipcRenderer.invoke('images:order', ids, before),
  pickImages: () => ipcRenderer.invoke('images:pick'),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  startLogin: () => ipcRenderer.invoke('login:start'),
  runPost: (payload) => ipcRenderer.invoke('post:run', payload),
  archiveGroup: id => ipcRenderer.invoke('group:archive', id),
  validateGroup: url => ipcRenderer.invoke('group:validate', url),
  browserState: () => ipcRenderer.invoke('browser:get'),
  onBrowserState: cb => subscribe('browser:state', cb),
  onProgress: cb => subscribe('progress', cb),
});
