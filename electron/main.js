const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const { queueWorker } = require('./queue-worker');
const { workspaceService } = require('./storage/service');
const { pathToFileURL } = require('node:url');
const { groupUrl } = require('./validation');

// No bundled Chromium: poster.js drives the user's installed Chrome/Edge via
// Playwright's `channel` option, so there is no browser to point Playwright at.
const poster = require('./poster');

const PROFILE_DIR = () => path.join(app.getPath('userData'), 'chrome-profile');

let win = null;
let storage;
let storageError;
let worker;
function queueEvent(event) {
  if (win && !win.isDestroyed()) win.webContents.send('queue:changed',event);
}
const pickedImages = new Set();
const entry = path.join(__dirname, '..', 'renderer', 'index.html');

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== pathToFileURL(entry).href)
      throw new Error('Nguồn IPC không hợp lệ.');
    return fn(event, ...args);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 864,
    icon: path.join(__dirname, '..', 'icon.svg.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.removeMenu();
  win.loadFile(entry);
}

poster.changes.on('state', state => {
  if (win && !win.isDestroyed()) win.webContents.send('browser:state', state);
});

// ---- IPC ----
handle('settings:load', () => {
  if (!storage) throw new Error(storageError);
  return storage.load();
});
handle('settings:save', (_event, data) => {
  if (!storage) throw new Error(storageError);
  try { storage.save(data, { writeCaption: false }); }
  catch (error) {
    if (error.message.includes('group_has_pending_schedule')) throw new Error('Hãy xử lý lịch đang chờ trước khi lưu trữ nhóm.');
    throw new Error('Không lưu được dữ liệu. Kiểm tra dữ liệu trùng, database bị khóa hoặc dung lượng đĩa.');
  }
  return true;
});

handle('shell:open', (_e, url) => {
  return shell.openExternal(groupUrl(url));
});

function workspace() {
  if (!storage) throw new Error(storageError);
  return storage;
}
handle('posts:list', () => workspace().posts.list());
handle('posts:get', (_e,id) => workspace().posts.get(id));
handle('posts:create', (_e) => workspace().posts.create());
handle('posts:duplicate', (_e,id) => workspace().posts.create({sourceId:id}));
handle('posts:from-template', (_e,id) => workspace().posts.create({templateId:id}));
handle('posts:open', (_e,id) => workspace().posts.open(id));
handle('posts:save', (_e,id,patch) => workspace().posts.save(id,patch));
handle('posts:status', (_e,id,status) => workspace().posts.changeStatus(id,status));
handle('group:archived', () => workspace().archivedGroups());
handle('group:restore', (_e,id) => workspace().restoreGroup(id));

handle('images:list', (_e,id) => {
  workspace().posts.get(id);
  return storage.images.list(id);
});
async function importImages(_e,id,paths) {
  try { return await storage.images.add(paths,id); }
  catch { throw new Error('Không nhập được ảnh. Kiểm tra tệp, định dạng và thư mục media.'); }
}
handle('images:drop', importImages);
handle('images:add', (event,id,paths) => {
  if (!Array.isArray(paths) || paths.some(file=>!pickedImages.has(file)))
    throw new Error('Hãy chọn ảnh qua hộp thoại hoặc kéo thả tệp.');
  for (const file of paths) pickedImages.delete(file);
  return importImages(event,id,paths);
});
handle('images:order', (_e, id, ids, before) => {
  try { return storage.images.setOrder(ids,before,id); }
  catch { throw new Error('Không lưu được thứ tự ảnh.'); }
});
handle('images:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }],
  });
  if (res.canceled) return [];
  for (const file of res.filePaths) pickedImages.add(file);
  return res.filePaths;
});

handle('group:archive', (_e, id) => {
  try { storage.archiveGroup(id); }
  catch (error) {
    if (error.message.includes('group_has_pending_schedule')) throw new Error('Hãy xử lý lịch liên quan trước khi lưu trữ nhóm.');
    throw new Error('Không lưu trữ được nhóm.');
  }
});
handle('group:validate', (_e, url) => groupUrl(url));
handle('browser:get', () => poster.browserState());
handle('login:start', async () => {
  try { return await poster.openLogin(PROFILE_DIR()); }
  catch { throw new Error('Không mở được trang đăng nhập Facebook.'); }
});

function queueAction(action,kick=false) {
  return (_event,...args)=>{
    try {
      const result=action(workspace().queue,...args);
      if(kick&&!result?.needsConfirmation)worker.kick();
      return result;
    } catch(error){
      if(error.code)throw new Error('Không thể cập nhật hàng đợi. Dữ liệu chưa được ghi.');
      throw error;
    }
  };
}
handle('post:run',queueAction((q,id,accepted)=>q.create(id,accepted),true));
handle('queue:list',queueAction(q=>q.history.list({active:true})));
handle('queue:detail',queueAction((q,id)=>q.history.detail(id)));
handle('queue:target',queueAction((q,id,target)=>q.history.target(id,target)));
handle('queue:pause',queueAction((q,id)=>q.pause(id)));
handle('queue:resume',queueAction((q,id)=>q.resume(id),true));
handle('queue:cancel',queueAction((q,id)=>q.cancel(id)));
handle('queue:retry',queueAction((q,id,targets,checked)=>q.retry(id,targets,checked),true));
handle('queue:confirm',queueAction((q,id,target)=>q.confirm(id,target)));
handle('history:list',queueAction((q,filter)=>q.history.list(filter)));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  try {
    const dir=app.getPath('userData');
    storage=workspaceService(dir,queueEvent);
    storage.queue.recover();
    worker=queueWorker(storage.queue,poster,dir,()=>queueEvent({error:true}));
  }
  catch (error) {
    storage?.close();
    storage=undefined;
    storageError = /^(Dữ liệu|Chỉ có|settings\.json|Kiểm tra|Phiên bản|Database không|Đối soát)/.test(error.message)
      ? error.message : 'Không mở được SQLite. Kiểm tra quyền ghi, khóa database hoặc dung lượng đĩa.';
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit',()=>{worker?.stop();storage?.close();});
