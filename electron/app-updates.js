const { existsSync } = require("node:fs");
const { join } = require("node:path");

function updateEligibility({ platform, packaged, resources, exists = existsSync }) {
  return platform === "win32" && packaged &&
    exists(join(resources, "facebook-tools-nsis-installed")) &&
    exists(join(resources, "app-update.yml"));
}

function releaseNotes(value, version) {
  const note = Array.isArray(value) ? value.find(entry => entry?.version === version)?.note : value;
  return typeof note === "string" ? note.slice(0, 8000) : "";
}

function updateInterlock({ browserLease, blocked, wake }) {
  let reserved = false;
  return {
    get reserved() { return reserved; },
    reserve() {
      if (reserved || blocked()) return null;
      const release = browserLease.acquire("app-update");
      if (!release) return null;
      reserved = true;
      return () => {
        reserved = false;
        release();
        wake();
      };
    },
  };
}

function windowsUpdater(NsisUpdater, app) {
  let launch = null;
  // electron-updater 6.8 schedules app.quit() before its NSIS spawn promise
  // settles. Defer that quit until Windows actually starts the installer.
  class CoordinatedUpdater extends NsisUpdater {
    spawnLog(...args) {
      const attempt = launch;
      return super.spawnLog(...args).then(result => {
        if (attempt && attempt === launch && result) {
          attempt.started = true;
          if (attempt.deferredQuit) setImmediate(() => {
            if (attempt === launch) app.quit();
          });
        }
        return result;
      });
    }
    quitAndInstall(...args) {
      if (!this.installerPath || !existsSync(this.installerPath))
        throw new Error("Downloaded installer is missing");
      launch = { started: false, deferredQuit: false };
      return super.quitAndInstall(...args);
    }
    abandonInstall() {
      launch = null;
      this.quitAndInstallCalled = false;
    }
  }
  const updater = new CoordinatedUpdater();
  app.on("before-quit", event => {
    if (launch && !launch.started) {
      launch.deferredQuit = true;
      event.preventDefault();
    }
  });
  return updater;
}

function appUpdates({ updater, version, notify, reserveInstall, installTimeout = 10000 }) {
  let state = { version, status: updater ? "idle" : "disabled" };
  let release;
  let timer;
  function change(patch) {
    state = { ...state, ...patch };
    notify(state);
  }
  function installFailed() {
    if (state.status !== "installing") return;
    clearTimeout(timer);
    updater.abandonInstall?.();
    release?.();
    release = undefined;
    change({ status: "ready", message: "Không thể khởi động trình cài đặt. Hãy thử lại." });
  }
  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.logger = null;
    updater.on("error", installFailed);
    updater.on("download-progress", ({ percent }) => {
      if (state.status === "downloading" && Number.isFinite(percent))
        change({ percent: Math.max(0, Math.min(100, Math.floor(percent))) });
    });
  }
  return {
    read: () => state,
    async check() {
      if (!["idle", "latest", "available", "error"].includes(state.status)) return state;
      change({ status: "checking", nextVersion: null, notes: "", message: null });
      try {
        const result = await updater.checkForUpdates();
        if (!result || typeof result.isUpdateAvailable !== "boolean") throw new Error();
        const info = result.updateInfo;
        if (result.isUpdateAvailable && typeof info?.version !== "string") throw new Error();
        change(result.isUpdateAvailable
          ? { status: "available", nextVersion: info.version, notes: releaseNotes(info.releaseNotes, info.version) }
          : { status: "latest" });
      } catch {
        change({ status: "error", message: "Không kiểm tra được cập nhật. Hãy kiểm tra kết nối hoặc thử lại khi bản phát hành đã có đủ tệp." });
      }
      return state;
    },
    async download() {
      if (state.status !== "available") return state;
      change({ status: "downloading", percent: 0, message: null });
      try {
        const files = await updater.downloadUpdate();
        if (!Array.isArray(files) || !files.length) throw new Error();
        change({ status: "ready", percent: 100 });
      } catch {
        change({ status: "available", message: "Không tải hoặc xác minh được bản cập nhật. Bản đang dùng vẫn được giữ nguyên." });
      }
      return state;
    },
    install() {
      if (state.status !== "ready") return state;
      release = reserveInstall();
      if (!release) {
        change({ message: "Ứng dụng đang xử lý công việc. Hãy thử lại khi công việc hiện tại kết thúc." });
        return state;
      }
      change({ status: "installing", message: null });
      timer = setTimeout(installFailed, installTimeout);
      timer.unref?.();
      try {
        updater.quitAndInstall(false);
      } catch {
        installFailed();
      }
      return state;
    },
    onInstallerQuit() {
      if (state.status === "installing") clearTimeout(timer);
    },
  };
}

module.exports = { appUpdates, updateEligibility, updateInterlock, windowsUpdater };
