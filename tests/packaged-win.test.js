const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { _electron } = require("playwright");

const exe = process.env.FT_PACKAGED_EXE;
test("Packaged Windows app upgrades a schema 8 fixture and preserves terminal history on deletion", {
  skip: !exe || process.platform !== "win32",
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-packaged-upgrade-"));
  const profile = path.join(dir, "profile");
  const source = path.join(dir, "v8");
  fs.mkdirSync(profile);
  fs.mkdirSync(source);
  const archive = path.join(dir, "v8.tar");
  execFileSync("git", ["archive", "--format=tar", "--output=" + archive, "3b22b01",
    "electron", "renderer/utils/calendar-time.js"]);
  execFileSync("tar.exe", ["-xf", archive, "-C", source]);
  t.after(() => fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
  const { workspaceService } = require(path.join(source, "electron/storage/service"));
  const { saveSchedule } = require(path.join(source, "electron/storage/snapshots"));
  const old = workspaceService(profile);
  const dbPath = path.join(profile, "facebook-tools.db");
  const seed = new DatabaseSync(dbPath);
  seed.exec("PRAGMA foreign_keys=ON");
  let post, livePost, pendingPost, schedule, run, saved, totals, imagePath;
  try {
    assert.equal(seed.prepare("SELECT max(version) v FROM schema_migrations").get().v, 8);
    const group = old.directory.upsert({ label:"Nhóm fixture", url:"https://facebook.com/groups/fixture", folder:"" });
    post = old.posts.create();
    old.posts.save(post, {title:"Bài fixture",body:"Nội dung fixture",groupIds:[group]});
    const [image] = await old.images.add([path.resolve("icon.svg.png")], post);
    imagePath = image.path;
    schedule = saveSchedule(seed, {postId:post, groupIds:[group], dueAt:Date.now()+3_600_000});
    run = old.queue.enqueueSchedule(schedule);
    const target = old.queue.next();
    assert.equal(old.queue.claim(target),true);
    old.queue.finish(target,"prepared",null);
    old.queue.confirm(run,target.id);
    livePost = old.posts.create();
    old.posts.save(livePost,{body:"Lượt chờ",groupIds:[group]});
    old.queue.create(livePost);
    pendingPost = old.posts.create();
    old.posts.save(pendingPost,{body:"Lịch chờ",groupIds:[group]});
    saveSchedule(seed,{postId:pendingPost,groupIds:[group],dueAt:Date.now()+3_600_000});
    // The renderer receives ordinary objects through IPC; SQLite returns
    // null-prototype records in the version 8 fixture.
    saved = JSON.parse(JSON.stringify(old.queue.history.detail(run)));
    totals = old.dashboard(7).totals;
  } finally { seed.close(); old.close(); }
  const app = await _electron.launch({executablePath:exe,args:["--user-data-dir="+profile]});
  try {
    const info = await app.evaluate(({app}) => {
      const fs = process.getBuiltinModule("node:fs");
      const p = app.getAppPath();
      return { packaged:app.isPackaged, name:app.getName(), version:app.getVersion(), arch:process.arch,
        asar:p.endsWith(".asar"), files:[
          "icon.svg.png","electron/main.js","electron/preload.js","renderer/index.html",
          "renderer/app.js","renderer/styles/workspace.css","electron/storage/detachable-posts.sql",
          "renderer/assets/facebook-tools.svg","renderer/assets/facebook-tools.png","renderer/assets/facebook-tools.ico",
          "node_modules/playwright/package.json","node_modules/playwright-core/package.json",
        ].every(file=>fs.existsSync(p+"/"+file)) };
    });
    assert.deepEqual(info,{packaged:true,name:"Facebook Tools",version:"1.0.0",arch:"x64",asar:true,files:true});
    const page = await app.firstWindow();
    for (const name of ["Tổng quan","Nhóm Facebook","Bài viết","Mẫu nội dung","Lịch đăng bài","Hàng đợi","Lịch sử","Cài đặt"]) {
      await page.getByRole("navigation").getByRole("button",{name,exact:true}).click();
      await page.getByRole("heading",{name,level:1,exact:true}).waitFor();
    }
    const result = await page.evaluate(async ({ post, livePost, pendingPost, schedule, run }) => {
      const api = window.api;
      const removed = await api.deleteRecords("posts",[post,livePost,pendingPost]);
      return { statuses:removed.map(row=>row.status), history:await api.runDetail(run),
        schedule:await api.scheduleDetail(schedule), totals:(await api.dashboard(7)).totals };
    },{post,livePost,pendingPost,schedule,run});
    assert.deepEqual(result.statuses,["deleted","blocked","blocked"]);
    assert.equal(result.schedule.post_id,null);
    assert.equal(result.schedule.body_snapshot,saved.body_snapshot);
    assert.equal(result.history.source_post_id,null);
    assert.equal(result.history.schedule_id,saved.schedule_id);
    assert.equal(result.history.body_snapshot,saved.body_snapshot);
    assert.deepEqual(result.history.images,saved.images);
    assert.deepEqual(result.history.events,saved.events);
    assert.deepEqual(result.history.targets,saved.targets);
    assert.deepEqual(result.totals,totals);
    assert.ok(fs.existsSync(imagePath));
  } finally { await app.close(); }
  const upgraded = new DatabaseSync(dbPath,{readOnly:true});
  try {
    assert.equal(upgraded.prepare("SELECT max(version) v FROM schema_migrations").get().v,9);
    assert.deepEqual(upgraded.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.equal(upgraded.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  } finally { upgraded.close(); }
});
