const { app, BrowserWindow, ipcMain, dialog, powerMonitor, screen, nativeImage } = require('electron');
const { normalBounds, lockInteractiveResize } = require('./window-layout');
const path = require('node:path');
const fs = require('node:fs');
const {Worker}=require('node:worker_threads');
const { scheduler } = require('./scheduler');
const { collector } = require('./chrome-group-collector');
const { queueWorker } = require('./queue-worker');
const { pageJoinWorker } = require('./page-join-worker');
const { workspaceService } = require('./storage/service');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { groupUrl } = require('./validation');
const { appUpdates, updateEligibility, updateInterlock, windowsUpdater } = require('./app-updates');

// Product metadata can change without moving existing databases or browser profiles.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const legacyData = path.join(app.getPath('appData'), 'Multi-Post');
  fs.mkdirSync(legacyData, { recursive: true });
  app.setPath('userData', legacyData);
}
app.setName('Facebook Tools');
if (process.platform === 'win32') app.setAppUserModelId('com.multipost.app');

// No bundled Chromium: poster.js drives the user's installed Chrome/Edge via
// Playwright's `channel` option, so there is no browser to point Playwright at.
const poster = require('./poster');

const PROFILE_DIR = () => path.join(app.getPath('userData'), 'chrome-profile');

let win = null;
let storage;
let storageError;
let importer;
let chromeCollector;
let importSequence=0;
const importRequests=new Map();
let worker;
let joinWorker, workTimer;
let scheduleTimer;
let startupNotice;
let updates;
let activeRequests = 0;
const updateGate = updateInterlock({
  browserLease: poster.lease,
  blocked: () => activeRequests > 0 || !storage,
  wake: () => worker?.kick(),
});
const notifiedRuns = new Map();
function send(channel,event) {
  if(win&&!win.isDestroyed())win.webContents.send(channel,event);
}
function queueEvent(event) {
  send('queue:changed',event);
  if(!event.runId||!storage)return;
  const status=storage.queue.run(event.runId).status;
  if(notifiedRuns.get(event.runId)===status)return;
  notifiedRuns.set(event.runId,status);
  if(['paused','completed','partial_failed','failed','interrupted'].includes(status))
    send('workspace:notice',{type:'run',status});
}
const pickedImages = new Set();
const entry = path.join(__dirname, '..', 'renderer', 'index.html');
const entryHost = pathToFileURL(entry).host;

function isRendererDocument(value) {
  try {
    const url = new URL(value);
    // Chromium can leave ~ unescaped in a Windows 8.3 path while Node encodes
    // it as %7E. Compare the decoded path, not the spelling of the file URL.
    return url.protocol === 'file:' && url.host === entryHost &&
      !url.search && !url.hash && fileURLToPath(url) === entry;
  } catch {
    return false;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame || !isRendererDocument(event.senderFrame.url))
      throw new Error('Nguồn IPC không hợp lệ.');
    if (channel.startsWith('updates:')) {
      if (args.length) throw new Error('Yêu cầu cập nhật không hợp lệ.');
      return fn(event);
    }
    if (updateGate.reserved) throw new Error('Ứng dụng đang chuẩn bị cài bản cập nhật.');
    const result = fn(event, ...args);
    if (!result || typeof result.then !== 'function') return result;
    activeRequests++;
    return result.finally(() => { activeRequests--; });
  });
}

handle('updates:read', () => updates.read());
handle('updates:check', () => updates.check());
handle('updates:download', () => updates.download());
handle('updates:install', () => updates.install());

function createWindow() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  win = new BrowserWindow({
    ...normalBounds(display.workArea),
    resizable: true,
    maximizable: true,
    fullscreenable: false,
    backgroundColor: '#F5F7FB',
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'facebook-tools.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  lockInteractiveResize(win);
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  win.webContents.session.setPermissionCheckHandler(()=>false);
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
    if (error.message.startsWith('Hãy sửa hoặc hủy lịch')) throw error;
    throw new Error('Không lưu được dữ liệu. Kiểm tra dữ liệu trùng, database bị khóa hoặc dung lượng đĩa.');
  }
  return true;
});

handle('browser:open-group', async (_e, url) => {
  try { await poster.openGroup(PROFILE_DIR(), url); }
  finally { if (!poster.lease.owner) worker?.kick(); }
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
handle('images:thumbnail', async (_e,id) => {
  const local = workspace();
  local.posts.get(id);
  const first = local.images.list(id)[0];
  if (!first) return null;
  try {
    const image = await nativeImage.createThumbnailFromPath(first.path, { width: 96, height: 96 });
    return image.isEmpty() ? null : image.toDataURL();
  } catch { return null; }
});
async function importImages(_e,id,paths) {
  try { return await storage.images.add(paths,id); }
  catch { throw new Error('Không nhập được ảnh. Chọn tối đa 100 ảnh mỗi lần (50 MiB mỗi ảnh) và kiểm tra định dạng.'); }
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
function importRequest(action,input){
  workspace();
  if(!importer){
    const worker=new Worker(path.join(__dirname,'group-import-worker.js'),{workerData:{dbFile:path.join(app.getPath('userData'),'facebook-tools.db')}});
    importer=worker;
    worker.on('message',message=>{
      if(message.progress){send('group-import:progress',message.progress);return;}
      const request=importRequests.get(message.id);
      if(!request)return;
      importRequests.delete(message.id);
      if(message.error)request.reject(new Error(message.error));else request.resolve(message.result);
    });
    const onExit=()=>{
      if(importer!==worker)return;
      importer=null;
      for(const {reject} of importRequests.values())reject(new Error('Tiến trình nhập đã dừng.'));
      importRequests.clear();
    };
    worker.on('error',onExit);
    worker.on('exit',onExit);
  }
  return new Promise((resolve,reject)=>{
    const id=++importSequence;
    importRequests.set(id,{resolve,reject});
    importer.postMessage({id,action,input});
  });
}
handle('library:load',()=>workspace().loadLibrary());
handle('library:save',(_e,data)=>{
  const {caption,folders,templates,timezone,appearance}=data??{};
  workspace().saveLibrary({caption,folders,templates,timezone,appearance});
});
handle('groups:page',(_e,filters)=>importRequest('directory-page',filters));
handle('groups:ids',(_e,filters)=>importRequest('directory-ids',filters));
handle('groups:active-matches',(_e,filters)=>importRequest('directory-active-matches',filters));
function groupMutation(fn){
 return (_event,input)=>{
   try{return fn(workspace().directory,input);}
   catch(error){if(error.code)throw new Error('Không lưu được nhóm hoặc danh mục.');throw error;}
 };
}
handle('groups:upsert',groupMutation((dir,input)=>dir.upsert(input)));
handle('groups:batch',(_e,input)=>importRequest('directory-batch',input));
handle('group-import:file',async()=>{
  const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Danh sách nhóm UTF-8',extensions:['json','csv','txt']}]});
  if(result.canceled)return null;
  const file=result.filePaths[0];
  const format={'.json':'json','.csv':'csv','.txt':'urls'}[path.extname(file).toLowerCase()];
  if(!format)throw new Error('Định dạng tệp không hỗ trợ.');
  return importRequest('preview',{file,format});
});
handle('group-import:text',(_e,text)=>{
  if(typeof text!=='string'||text.length>10_000_000)throw new Error('Danh sách URL vượt quá giới hạn nhập.');
  return importRequest('preview',{text,format:'urls'});
});
handle('group-import:page',(_e,token,status,page)=>importRequest('page',{token,status,page}));
handle('group-import:commit',(_e,token)=>importRequest('commit',{token}));
handle('group-import:report',async(_e,token)=>{
  const result=await dialog.showSaveDialog(win,{defaultPath:'ket-qua-nhap-nhom.json',filters:[{name:'JSON',extensions:['json']}]});
  if(result.canceled)return false;
  return importRequest('report',{token,file:result.filePath});
});
handle('records:delete',async(_e,kind,ids)=>{
  try {
    const result=kind==='groups'?await importRequest('directory-delete',ids):workspace().deleteRecords(kind,ids);
    if(kind==='schedules'&&result.some(row=>row.status==='deleted'))send('schedule:changed',{type:'changed'});
    return result;
  }catch(error){
    if(error.code)throw new Error('Không thể xóa dữ liệu. Toàn bộ lô đã được hoàn tác.');
    throw error;
  }
});
handle('chrome-groups:tabs',()=>{workspace();return chromeCollector.list();});
handle('chrome-groups:start',(_e,id,source)=>{workspace();return chromeCollector.start(id,source);});
handle('chrome-groups:stop',()=>{chromeCollector?.stop();});
handle('group:validate', (_e, url) => groupUrl(url));
handle('browser:get', () => poster.browserState());
handle('login:start', async () => {
  try { return await poster.openLogin(PROFILE_DIR()); }
  catch(error) { if(poster.lease.owner)throw new Error('Chrome đang bận.');throw new Error('Không mở được trang đăng nhập Facebook.'); }
  finally {if(!poster.lease.owner)worker?.kick();}
});

function queueAction(action,kick=false) {
  return (_event,...args)=>{
    try {
      const result=action(workspace().queue,...args);
      if(kick&&!result?.needsConfirmation&&!result?.modeConflict)worker.kick();
      return result;
    } catch(error){
      if(error.code)throw new Error('Không thể cập nhật hàng đợi. Dữ liệu chưa được ghi.');
      throw error;
    }
  };
}
async function confirmPublishingPage() {
  const observed = await poster.readPublishingPage(true);
  const id = typeof observed === 'string' ? observed : observed.id;
  const name = typeof observed === 'object' ? observed.name : null;
  const { response } = await require('electron').dialog.showMessageBox(win, {
    type: 'question', buttons: ['Hủy', 'Xác nhận Page'], defaultId: 0, cancelId: 0,
    message: 'Dùng Page Facebook đã xác minh?',
    detail: (name || 'Không đọc được tên Page') + ' · Loại: Page · ID: ' + id + '. Nếu đổi Page trước khi gửi, ứng dụng sẽ tạm dừng.',
  });
  if (response !== 1) throw Error('Chưa xác nhận Page đăng bài.');
  return id;
}
handle('post:identity',()=>poster.readPublishingPage(true));
handle('post:run',async (_e,id,accepted,mode,delay)=>{
  if (!['prepare','publish'].includes(mode)) throw new Error('Yêu cầu thiếu chế độ thực thi. Hãy mở lại ứng dụng.');
  const expectedPage = mode === 'publish' ? await confirmPublishingPage() : null;
  const result = workspace().queue.create(id,accepted,mode,delay,expectedPage);
  worker.kick();
  return result;
});
handle('browser-jobs:state',()=>workspace().browserJobs.state());
handle('browser-jobs:unblock',async()=>{
  const jobs=workspace().browserJobs;
  const release=poster.lease.acquire('unblock');
  if (!release) throw new Error('Trình duyệt đang được sử dụng.');
  try {
    if(await poster.browserState()!=='authenticated') throw new Error('Hãy hoàn tất xác minh và kết nối lại Facebook trước.');
    jobs.unblock();
  } finally { release(); }
});
handle('page-join:list',()=>workspace().browserJobs.list());
handle('page-join:targets',(_e,id,page)=>workspace().browserJobs.targets(id,page));
handle('page-join:create',(_e,pageId,ids)=>workspace().browserJobs.create(pageId,ids));
handle('page-join:probe',(_e,pageId,url)=>poster.probeGroup(pageId,url));
handle('page-join:control',(_e,id,action)=>workspace().browserJobs.control(id,action));
handle('queue:list',queueAction(q=>q.history.list({active:true})));
handle('queue:detail',queueAction((q,id)=>q.history.detail(id)));
handle('queue:target',queueAction((q,id,target)=>q.history.target(id,target)));
handle('queue:pause',queueAction((q,id)=>q.pause(id)));
handle('queue:resume',queueAction((q,id)=>q.resume(id),true));
handle('queue:cancel',queueAction((q,id)=>q.cancel(id)));
handle('queue:retry',queueAction((q,id,targets,checked)=>q.retry(id,targets,checked),true));
handle('queue:confirm',queueAction((q,id,target)=>q.confirm(id,target)));
handle('history:list',queueAction((q,filter)=>q.history.list(filter)));

function scheduleAction(action,changed=false){
  return (_event,...args)=>{
    try{
      const result=action(workspace().schedules,...args);
      if(changed)send('schedule:changed',{type:'changed'});
      return result;
    }catch(error){
      if(error.code&&error.code!=='INVALID_SNAPSHOT')throw new Error('Không thể hoàn tất thao tác lịch.');
      if(error instanceof RangeError)throw new Error('Ngày, giờ hoặc múi giờ không hợp lệ.');
      throw error;
    }
  };
}
handle('schedule:startup-notice',()=>{const event=startupNotice;startupNotice=null;return event;});
handle('schedule:list',scheduleAction(s=>s.list()));
handle('schedule:detail',scheduleAction((s,id)=>s.detail(id)));
handle('schedule:create',async (e,input)=>{
  const expectedPage = input?.mode === 'publish' ? await confirmPublishingPage() : null;
  return scheduleAction(s=>s.save({...input,id:undefined,expectedPage}),true)(e);
});
handle('schedule:update',async (e,id,input)=>{
  if(typeof id!=='string'||!id.trim())throw new Error('ID lịch không hợp lệ.');
  const expectedPage = input?.mode === 'publish' ? await confirmPublishingPage() : null;
  return scheduleAction(s=>s.save({...input,id,expectedPage}),true)(e);
});
handle('schedule:cancel',scheduleAction((s,id)=>s.cancel(id),true));
handle('schedule:prepare-missed',scheduleAction((_s,id)=>scheduleTimer.prepareMissed(id)));
handle('dashboard:read',(_e,days)=>workspace().dashboard(days));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  const eligible = updateEligibility({
    platform: process.platform, packaged: app.isPackaged, resources: process.resourcesPath,
  });
  updates = appUpdates({
    updater: eligible ? windowsUpdater(require('electron-updater').NsisUpdater, app) : null,
    version: app.getVersion(),
    notify: state => send('updates:changed', state),
    reserveInstall: updateGate.reserve,
  });
  if (eligible) app.once('will-quit', updates.onInstallerQuit);
  try {
    const dir=app.getPath('userData');
    storage=workspaceService(dir,queueEvent);
    storage.queue.recover();
    storage.browserJobs.recover();
    worker=queueWorker(storage.queue,poster,dir,()=>queueEvent({error:true}));
    chromeCollector=collector({poster,write:(rows,source)=>importRequest('chrome-import',{rows,source}),
      notify:event=>send('chrome-groups:progress',event),wake:()=>worker.kick()});
    scheduleTimer=scheduler({schedules:storage.schedules,queue:storage.queue,kick:()=>worker.kick(),
      canDispatch:()=>!updateGate.reserved&&!storage.browserJobs.state().blocked_reason,
      emit:event=>{if(!win)startupNotice=event;else send('schedule:changed',event);}});
    powerMonitor.on('suspend',scheduleTimer.suspend);
    powerMonitor.on('resume',scheduleTimer.resume);
    scheduleTimer.start();
    joinWorker=pageJoinWorker(storage.browserJobs,poster,()=>queueEvent({error:true}));
    workTimer=setInterval(()=>{
      if (updateGate.reserved || poster.lease.owner) return;
      // Join and post share a lease. Give a ready join the first attempt;
      // its own persisted cooldown leaves room for other work between joins.
      joinWorker.kick().catch(()=>queueEvent({error:true}));
      worker.kick();
    },1000);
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
app.on('will-quit',()=>{clearInterval(workTimer);scheduleTimer?.stop();worker?.stop();joinWorker?.stop();chromeCollector?.stop();importer?.terminate();storage?.close();});
