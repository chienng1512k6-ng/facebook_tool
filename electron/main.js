const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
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
  try { storage.save(data); }
  catch (error) {
    if (error.message.includes('group_has_pending_schedule')) throw new Error('Hãy xử lý lịch đang chờ trước khi lưu trữ nhóm.');
    throw new Error('Không lưu được dữ liệu. Kiểm tra dữ liệu trùng, database bị khóa hoặc dung lượng đĩa.');
  }
  return true;
});

handle('shell:open', (_e, url) => {
  return shell.openExternal(groupUrl(url));
});

handle('images:list', () => storage?.images.list() || []);
handle('images:add', async (_e, paths) => {
  try { return await storage.images.add(paths); }
  catch { throw new Error('Không nhập được ảnh. Kiểm tra tệp, định dạng và thư mục media.'); }
});
handle('images:order', (_e, ids, before) => {
  try { return storage.images.setOrder(ids,before); }
  catch { throw new Error('Không lưu được thứ tự ảnh.'); }
});
handle('images:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }],
  });
  return res.canceled ? [] : res.filePaths;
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

handle('post:run', async (_e, payload) => {
  if (!storage || !payload || !Array.isArray(payload.images)) throw new Error('Bài viết không hợp lệ.');
  const allowed = new Set(storage.images.list().map(photo => photo.path));
  if (payload.images.some(file => !allowed.has(file))) throw new Error('Ảnh không thuộc bài đang soạn.');
  await poster.runPost({
    caption: payload.caption,
    images: payload.images,
    groups: payload.groups,
    onProgress: (line) => { if (win && !win.isDestroyed()) win.webContents.send('progress', line); },
  });
  return true;
});

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  try { storage = workspaceService(app.getPath('userData')); }
  catch (error) {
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
app.on('will-quit', () => storage?.close());
