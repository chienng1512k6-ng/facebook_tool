const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const settings = require('./settings');
const { groupUrl } = require('./validation');

// No bundled Chromium: poster.js drives the user's installed Chrome/Edge via
// Playwright's `channel` option, so there is no browser to point Playwright at.
const poster = require('./poster');

const SETTINGS_PATH = () => path.join(app.getPath('userData'), 'settings.json');
const PROFILE_DIR = () => path.join(app.getPath('userData'), 'chrome-profile');

let win = null;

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
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

poster.changes.on('state', state => {
  if (win && !win.isDestroyed()) win.webContents.send('browser:state', state);
});

// ---- IPC ----
ipcMain.handle('settings:load', () => settings.load(SETTINGS_PATH()));
ipcMain.handle('settings:save', (_e, data) => { settings.save(SETTINGS_PATH(), data); return true; });

ipcMain.handle('shell:open', (_e, url) => {
  return shell.openExternal(groupUrl(url));
});

ipcMain.handle('images:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }],
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('group:validate', (_e, url) => groupUrl(url));
ipcMain.handle('browser:get', () => poster.browserState());
ipcMain.handle('login:start', async () => {
  try { return await poster.openLogin(PROFILE_DIR()); }
  catch { throw new Error('Không mở được trang đăng nhập Facebook.'); }
});

ipcMain.handle('post:run', async (_e, payload) => {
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
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
