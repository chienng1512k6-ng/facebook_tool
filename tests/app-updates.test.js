const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { appUpdates, updateEligibility, updateInterlock, windowsUpdater } = require("../electron/app-updates");
const { browserLease } = require("../electron/browser-lease");
const { scheduler } = require("../electron/scheduler");

function fixture(overrides = {}) {
  const upstream = new EventEmitter();
  let installs = 0;
  Object.assign(upstream, {
    checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: {
      version: "1.0.2", releaseNotes: "<img src=x onerror=alert(1)>",
    } }),
    downloadUpdate: async () => ["installer.exe"],
    quitAndInstall: () => { installs++; },
  }, overrides);
  const service = appUpdates({ updater: upstream, version: "1.0.1", notify() {},
    reserveInstall: () => () => {} });
  return { upstream, service, installs: () => installs };
}

test("Updater is disabled for development, unpacked or missing feed", async () => {
  const installed = { platform: "win32", packaged: true, resources: "resources", exists: () => true };
  assert.equal(updateEligibility(installed), true);
  assert.equal(updateEligibility({ ...installed, platform: "linux" }), false);
  assert.equal(updateEligibility({ ...installed, packaged: false }), false);
  for (const missing of ["facebook-tools-nsis-installed", "app-update.yml"]) {
    assert.equal(updateEligibility({ ...installed, exists: p => !p.endsWith(missing) }), false);
  }
  const service = appUpdates({ version: "1.0.1" });
  assert.equal((await service.check()).status, "disabled");
  assert.equal((await service.download()).status, "disabled");
  assert.equal(service.install().status, "disabled");
});

test("No auto-download, install on exit or downgrade; supports already latest", async () => {
  const { upstream, service, installs } = fixture({
    checkForUpdates: async () => ({ isUpdateAvailable: false }),
  });
  assert.equal(upstream.autoDownload, false);
  assert.equal(upstream.autoInstallOnAppQuit, false);
  assert.equal(upstream.allowDowngrade, false);
  assert.equal(upstream.allowPrerelease, false);
  assert.equal((await service.check()).status, "latest");
  upstream.emit("quit");
  assert.equal(installs(), 0);
});

test("Missing feed, network or malformed response keeps the installed version", async () => {
  for (const check of [async () => null, async () => { throw Error("404"); },
    async () => { throw Error("offline"); }, async () => ({ isUpdateAvailable: true })]) {
    const { service } = fixture({ checkForUpdates: check });
    const state = await service.check();
    assert.equal(state.status, "error");
    assert.equal(state.version, "1.0.1");
  }
});

test("Only one check and download; no install until verified and explicitly requested", async () => {
  let finishCheck, finishDownload, checks = 0, downloads = 0;
  const { service, upstream, installs } = fixture({
    checkForUpdates: () => { checks++; return new Promise(resolve => { finishCheck = resolve; }); },
    downloadUpdate: () => { downloads++; return new Promise(resolve => { finishDownload = resolve; }); },
  });
  const checking = service.check();
  assert.equal((await service.check()).status, "checking");
  finishCheck({ isUpdateAvailable: true, updateInfo: { version: "1.0.2", releaseNotes: "<b>Note</b>" } });
  assert.equal((await checking).notes, "<b>Note</b>");
  const downloading = service.download();
  assert.equal((await service.download()).status, "downloading");
  assert.equal(service.install().status, "downloading");
  upstream.emit("download-progress", { percent: 42.3 });
  assert.equal(service.read().percent, 42);
  finishDownload(["verified.exe"]);
  assert.equal((await downloading).status, "ready");
  assert.equal(installs(), 0);
  service.install();
  service.install();
  assert.deepEqual([checks, downloads, installs()], [1, 1, 1]);
  service.onInstallerQuit();
});

test("Invalid installer and download failure cannot enable install", async () => {
  for (const downloadUpdate of [async () => [], async () => { throw Error("checksum"); }]) {
    const { service, installs } = fixture({ downloadUpdate });
    await service.check();
    assert.equal((await service.download()).status, "available");
    assert.ok(service.read().message);
    service.install();
    assert.equal(installs(), 0);
  }
});

test("Browser lease, active requests and scheduler interlock; failure restores coordination", async () => {
  const lease = browserLease();
  let active = false, kicks = 0, dispatched = 0;
  const gate = updateInterlock({ browserLease: lease, blocked: () => active, wake: () => kicks++ });
  const timer = scheduler({ schedules: { markMissed: () => 0, due: () => ["due"] },
    queue: { enqueueSchedule: () => { dispatched++; return "run"; } }, kick() {},
    canDispatch: () => !gate.reserved });
  timer.tick(true);
  const upstream = new EventEmitter();
  Object.assign(upstream, {
    checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "1.0.2" } }),
    downloadUpdate: async () => ["verified.exe"],
    quitAndInstall() {
      assert.equal(lease.owner, "app-update");
      assert.equal(gate.reserved, true);
      timer.tick();
      assert.equal(timer.prepareMissed("missed"), null);
      assert.equal(dispatched, 0);
      upstream.emit("error", new Error("cannot start"));
    },
  });
  const service = appUpdates({ updater: upstream, version: "1.0.1", notify() {}, reserveInstall: gate.reserve });
  await service.check();
  await service.download();
  active = true;
  assert.match(service.install().message, /đang xử lý/);
  active = false;
  for (const name of ["queue", "chrome-groups", "login", "open-group"]) {
    const release = lease.acquire(name);
    assert.match(service.install().message, /đang xử lý/);
    release();
  }
  assert.match(service.install().message, /Không thể khởi động/);
  assert.equal(gate.reserved, false);
  assert.equal(lease.owner, null);
  assert.equal(kicks, 1);
  timer.tick();
  assert.equal(dispatched, 1);
});

test("Early library quit is deferred until an installer process starts", async () => {
  const app = new EventEmitter();
  let exited = 0;
  app.quit = () => {
    let blocked = false;
    app.emit("before-quit", { preventDefault: () => { blocked = true; } });
    if (!blocked) exited++;
  };
  let finishSpawn;
  class FakeNsis {
    installerPath = __filename;
    spawnLog() {
      return new Promise(resolve => { finishSpawn = resolve; });
    }
    quitAndInstall() {
      this.spawnLog();
      app.quit();
    }
  }
  const updater = windowsUpdater(FakeNsis, app);
  updater.quitAndInstall();
  assert.equal(exited, 0);
  finishSpawn(true);
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  assert.equal(exited, 1);
});

test("Release notes render as text, never as HTML", { skip: !process.env.FB_BROWSER_TEST }, async () => {
  const { chromium } = require("playwright");
  const { build } = require("esbuild");
  const injection = '<img src=x onerror="window.notesRan=true">';
  const compiled = await build({ stdin: { contents: `
    import { UpdatePanel } from "./renderer/pages/UpdatePanel";
    ReactDOM.createRoot(document.getElementById("root")).render(<UpdatePanel />);
  `, loader: "jsx", resolveDir: process.cwd() }, bundle: true, write: false });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ path: "renderer/vendor/react.production.min.js" });
    await page.addScriptTag({ path: "renderer/vendor/react-dom.production.min.js" });
    await page.evaluate(notes => {
      window.api = { onUpdateChanged: () => () => {},
        updateState: async () => ({ version: "1.0.1", status: "available", nextVersion: "1.0.2", notes }) };
    }, injection);
    await page.addScriptTag({ content: compiled.outputFiles[0].text });
    await page.getByText("Ghi chú phát hành").click();
    await page.getByText(injection, { exact: true }).waitFor();
    assert.equal(await page.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.notesRan), undefined);
  } finally {
    await browser.close();
  }
});
