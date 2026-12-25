const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel, cb) {
  const listener = (_event, value) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  addDroppedImages: (id,files) => ipcRenderer.invoke('images:drop',id,
    files.map(file=>webUtils.getPathForFile(file)).filter(Boolean)),
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  listImages: id => ipcRenderer.invoke('images:list',id),
  addImages: (id,paths) => ipcRenderer.invoke('images:add', id, paths),
  orderImages: (id,ids,before) => ipcRenderer.invoke('images:order', id,ids,before),
  listPosts: () => ipcRenderer.invoke('posts:list'),
  getPost: id => ipcRenderer.invoke('posts:get',id),
  createPost: () => ipcRenderer.invoke('posts:create'),
  duplicatePost: id => ipcRenderer.invoke('posts:duplicate',id),
  createFromTemplate: id => ipcRenderer.invoke('posts:from-template',id),
  openPost: id => ipcRenderer.invoke('posts:open',id),
  savePost: (id,patch) => ipcRenderer.invoke('posts:save',id,patch),
  changePostStatus: (id,status) => ipcRenderer.invoke('posts:status',id,status),
  archivedGroups: () => ipcRenderer.invoke('group:archived'),
  restoreGroup: id => ipcRenderer.invoke('group:restore',id),
  pickImages: () => ipcRenderer.invoke('images:pick'),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  startLogin: () => ipcRenderer.invoke('login:start'),
  runPost: (id,accepted) => ipcRenderer.invoke('post:run', id,accepted),
  archiveGroup: id => ipcRenderer.invoke('group:archive', id),
  validateGroup: url => ipcRenderer.invoke('group:validate', url),
  browserState: () => ipcRenderer.invoke('browser:get'),
  onBrowserState: cb => subscribe('browser:state', cb),
  listQueue:()=>ipcRenderer.invoke('queue:list'),
  runDetail:id=>ipcRenderer.invoke('queue:detail',id),
  runTarget:(id,target)=>ipcRenderer.invoke('queue:target',id,target),
  pauseRun:id=>ipcRenderer.invoke('queue:pause',id),
  resumeRun:id=>ipcRenderer.invoke('queue:resume',id),
  cancelPending:id=>ipcRenderer.invoke('queue:cancel',id),
  retryTargets:(id,targets,checked)=>ipcRenderer.invoke('queue:retry',id,targets,checked),
  confirmPosted:(id,target)=>ipcRenderer.invoke('queue:confirm',id,target),
  listHistory:filter=>ipcRenderer.invoke('history:list',filter),
  onQueueChanged:cb=>subscribe('queue:changed',cb),
});
