const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { chromium, _electron } = require("playwright");
const { submitPost, postingRestricted, groupPostingRestricted } = require("../electron/publish");
const { openWorkspace } = require("../electron/storage/connection");
const { queueService } = require("../electron/storage/queue-service");
const { groupDirectory } = require("../electron/storage/group-directory");
const { saveSchedule } = require("../electron/storage/snapshots");
const { queueWorker } = require("../electron/queue-worker");

test("Submit keeps the tab alive until the fixture server completes the POST", {
  skip: !process.env.FB_BROWSER_TEST, timeout: 35_000,
}, async (t) => {
  const http = require("node:http");
  const browser = await chromium.launch({channel:"chrome",headless:true});
  t.after(() => browser.close());
  let received = 0, completed = 0;
  const server = http.createServer((req,res) => {
    if (req.method === "POST") {
      received++;
      const ms = Number(new URL(req.url,"http://localhost").searchParams.get("ms"));
      setTimeout(() => { completed++; res.end("done"); }, ms);
      return;
    }
    res.setHeader("Content-Type","text/html");
    res.end(`<dialog open><textarea>fixture</textarea><button>Post</button></dialog>
      <div role="status"></div><script>
      document.querySelector('button').onclick = async () => {
        document.querySelector('dialog').close();
        await fetch('/submit'+location.search, {method:'POST'});
        document.querySelector('[role=status]').textContent = 'Your post was published.';
      };
      </script>`);
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  for (const [index, ms] of [0,300,1500,10000].entries()) {
    const page = await browser.newPage();
    const destination = "http://127.0.0.1:" + server.address().port + "/?ms=" + ms;
    await page.goto(destination);
    const result = await submitPost({page, dialog:page.getByRole("dialog"), caption:"fixture", images:[],
      destination, verifyDestination:()=>assert.equal(page.url(),destination), beforeSubmit:()=>"send"});
    assert.equal(result.state,"submit_clicked");
    assert.equal(received,index+1);
    assert.equal(completed,index+1);
    await page.close();
  }
});

test("A group-only refusal is not reported as an account restriction",async()=>{
  const signals = text => ({locator:()=>({evaluateAll:async()=>[{text}]})});
  const group=signals("You can't post in this group");
  assert.equal(await groupPostingRestricted(group),true);
  assert.equal(await postingRestricted(group),false);
  assert.equal(await postingRestricted(signals("You are temporarily blocked from posting")),true);
});

test("Publish through the real Electron UI and IPC survives a replaced editor in the visible dialog", {
  skip: !process.env.FB_BROWSER_TEST || !process.env.FT_SMOKE,
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-publish-ui-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({
    caption: "Snapshot UI",
    groups: [{ id: "fixture", label: "Nhóm fixture", url: "https://facebook.com/groups/publish-ui", enabled: true }],
  }));
  const app = await _electron.launch({ args: [".", "--user-data-dir=" + dir] });
  t.after(async () => {
    await app.evaluate(async () => globalThis._publishFixture?.close()).catch(() => {});
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  await app.evaluate(async ({ app }) => {
    const local = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/package.json");
    const { chromium } = local("playwright");
    const poster = local("./electron/poster");
    local('electron').dialog.showMessageBox = async () => ({response:1});
    const launch = chromium.launchPersistentContext.bind(chromium);
    chromium.launchPersistentContext = async (profile) => {
      const browser = await launch(profile, { channel: "chrome", headless: true, serviceWorkers: "block" });
      await browser.exposeFunction("captureFixturePublish", (values)=>{
        globalThis.fixturePublish=values;
      });
      await browser.route("**/*", (route) => route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<button aria-label="Account"></button><header><nav><a href="/123">Acting as Page</a></nav></header>
          <button onclick="document.getElementById('composer').showModal()">Write something</button>
          <button onclick="window.wrong++">Đăng</button>
          <dialog><textarea></textarea><button>Đăng</button></dialog>
          <dialog id="composer"><textarea oninput="replaceEditor(this)"></textarea>
            <button id="submit" disabled onclick="send()">Đăng bài viết</button></dialog>
          <div aria-live="polite" id="result"></div>
          <script>
            window.wrong = window.sent = 0;
            function replaceEditor(old) {
              old.removeAttribute('oninput');
              const value = old.value;
              setTimeout(() => {
                const replacement = document.createElement('textarea');
                replacement.value = value;
                old.replaceWith(replacement);
                window.replaced = true;
                document.getElementById('submit').disabled = false;
              }, 250);
            }
            function send() {
              window.sent++;
              window.captureFixturePublish([window.sent,window.wrong,window.replaced]);
              document.getElementById('composer').close();
              result.textContent = 'Đã đăng bài viết.';
            }
          <\/script>`,
      }));
      globalThis._publishFixture = browser;
      return browser;
    };
    await poster.openLogin(app.getPath("userData") + "/fixture-chrome");
    const browser = globalThis._publishFixture;
    await browser.addCookies([{ name: "c_user", value: "fixture", url: "https://www.facebook.com" }]);
    await browser.pages().at(-1).goto("https://www.facebook.com/fixture");
  });
  const page = await app.firstWindow();
  await page.getByRole("navigation").getByRole("button", { name: "Bài viết", exact: true }).click();
  await page.getByRole("button", { name: "Mở bài chưa đặt tên", exact: true }).click();
  await page.getByRole("button", { name: "Đăng lên 1 nhóm", exact: true }).click();
  await page.getByText(/Chưa hỗ trợ “Thêm nhóm” trong một lần gửi/).waitFor();
  await page.getByRole("button", { name: "Bắt đầu đăng lên 1 nhóm", exact: true }).click();
  await page.getByText(/1 đã bấm Đăng thành công/).first().waitFor();
  const detail = await page.evaluate(async () => {
    const api = window.api;
    const history = await api.listHistory({});
    return await api.runDetail(history[0].id);
  });
  assert.equal(detail.mode, "publish");
  assert.equal(detail.targets[0].status, "submit_clicked");
  assert.equal(detail.targets[0].prepared_at, null);
  for (const name of ["worker_mode","adapter_mode","wait_upload","reserve_submit","click"])
    assert.ok(detail.steps.some((row) => row.step === name && row.target_id === detail.targets[0].id), name);
  assert.ok(detail.steps.some((row) => row.step === "wait_upload" && row.result === "skipped"));
  assert.doesNotMatch(JSON.stringify(detail.steps), /Snapshot UI|fixture-chrome/);
  assert.deepEqual(await app.evaluate(async () => {
    return globalThis.fixturePublish;
  }), [1, 0, true]);
  assert.equal(await app.evaluate(()=>globalThis._publishFixture.pages().some(tab=>tab.url().endsWith("/publish-ui"))),false);
});

test("Scoped submit waits for upload and completion evidence and never clicks twice",
  { skip: !process.env.FB_BROWSER_TEST }, async (t) => {
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const destination = "https://www.facebook.com/groups/123";
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html; charset=utf-8",
      body: `<button onclick="window.outside++">Đăng</button>
        <div role="dialog">
          <header><a href="/fixture-author">Tác giả fixture</a></header>
          <textarea>Nội dung snapshot</textarea>
          <div id="uploads"></div><div role="status" id="upload-status"></div>
          <button id="submit" onclick="send()">Đăng</button>
        </div><div role="alert" id="result"></div><main id="feed"></main>
        <script>
          window.outside = window.clicks = 0;
          window.setup = (images, output) => {
            window.output = output;

            if (!images) return;
            uploads.innerHTML = '<button>Xóa ảnh 1</button><button>Xóa ảnh 2</button><div role="progressbar">0</div>';
            document.getElementById('submit').disabled = true;
            setTimeout(() => {
              uploads.querySelector('[role="progressbar"]').remove();
              document.getElementById('upload-status').textContent = 'Đã tải lên tất cả ảnh';
              document.getElementById('submit').disabled = false;
            }, 500);
          };
          function send() {
            window.clicks++;
            document.querySelector('[role="dialog"]').remove();
            result.innerHTML = window.output ?? "";
          }
        <\/script>` }));
    for (const [images, notice] of [[false, "Đã đăng bài viết."], [true, "Không thể đăng bài viết."], [false, "Your post is pending approval"], [false, ""]]) {
      await page.goto(destination);
      await page.evaluate(([images, notice]) => window.setup(images, notice), [images, notice]);
      const steps = [];
      let boundaries = 0;
      const result = await submitPost({
        page, dialog: page.getByRole("dialog"), caption: "Nội dung snapshot",
        images: images ? ["one", "two"] : [], destination,
        verifyDestination: () => assert.equal(page.url(), destination),
        beforeSubmit: () => { boundaries++; return "send"; },
        uploadMs: 2500, resultMs: 500, trace: (...step) => steps.push(step),
      });
      const expected = images ? { state: "failed", reason: "submit_rejected" } :
        !notice ? {state:"unknown",reason:"submit_unknown",halt:true} :
        notice.startsWith("Your") ? {state:"pending_review"} : {state:"submit_clicked"};
      assert.deepEqual(result, expected);
      assert.ok(steps.some(([stage]) => stage === "observe_submit"));
      assert.equal(boundaries, 1);
      assert.deepEqual(await page.evaluate(() => [window.clicks, window.outside]), [1, 0]);
    }
    await page.goto(destination);
    const dialog = page.getByRole("dialog");
    await page.evaluate(() => { document.getElementById("submit").disabled = true; });
    const traces = [];
    await assert.rejects(submitPost({
      page, dialog, caption: "Nội dung snapshot", images: [], destination,
      verifyDestination: () => {}, beforeSubmit: () => assert.fail("Disabled button"),
      trace: (...entry) => traces.push(entry), buttonMs: 150,
    }), /button_disabled/);
    const diagnostic = traces.at(-1);
    assert.deepEqual(diagnostic.slice(0, 3), ["wait_button","failed","button_disabled"]);
    assert.equal(diagnostic[3].visible, true);
    assert.equal(diagnostic[3].enabled, false);
    assert.equal(await page.evaluate(() => window.clicks), 0);

    for (const scenario of ["compact", "busy_then_clear", "still_busy", "error"]) {
      await page.goto(destination);
      await page.evaluate((kind) => {
        const composer = document.querySelector('[role="dialog"]');
        const compact = '<section>' +
          '<span role="img" style="background-image:linear-gradient(blue,red)">preview</span>' +
          '<button>Chỉnh sửa tất cả</button><span>+15</span></section>';
        composer.insertAdjacentHTML("afterbegin", compact);
        window.output = "Đã đăng bài viết.";
        if (kind === "compact") return;
        composer.insertAdjacentHTML("afterbegin", '<div role="status">Đang tải ảnh</div>');
        if (kind !== "still_busy") setTimeout(() => {
          const replacement = composer.cloneNode(true);
          replacement.querySelector('[role="status"]').textContent = kind === "error" ? "Không thể tải ảnh" : "";
          composer.replaceWith(replacement);
        }, 200);
      }, scenario);
      const steps = [];
      let calls = 0;
      const post = submitPost({
        page, dialog: page.getByRole("dialog"), caption: "Nội dung snapshot", images: Array(16).fill("fixture"),
        destination, verifyDestination: () => {}, uploadMs: 800,
        beforeSubmit: () => {
          calls++;
          return "send";
        },
        trace: (...row) => steps.push(row),
      });
      if (scenario === "compact" || scenario === "busy_then_clear") {
        if (scenario === "busy_then_clear") {
          assert.equal(await page.evaluate(() => window.clicks), 0);
        }
        assert.equal((await post).state, "submit_clicked");
        assert.equal(await page.evaluate(() => window.clicks), 1);
        assert.equal(calls, 1);
        assert.ok(steps.some(([step, , , data]) => step === "upload_policy" &&
          data.note === "Không xác minh số lượng ảnh trước khi đăng"));
      } else {
        const reason = scenario === "still_busy" ? "upload_busy" : "upload_error";
        await assert.rejects(post, new RegExp(reason));
        assert.equal(await page.evaluate(() => window.clicks), 0);
        assert.equal(calls, 0);
        const details = steps.at(-1)[3];
        assert.equal(details.visibleDialogs, 1);
        assert.equal(details.button.enabled, true);
        assert.equal(details.note, "Không xác minh số lượng ảnh trước khi đăng");
        assert.equal(details.attached, undefined);
      }
    }
    await page.goto(destination);
    const handle = await dialog.getByRole("button", { name: "Đăng", exact: true }).elementHandle();
    const click = handle.click;
    const forcedError = t.mock.method(Object.getPrototypeOf(handle), "click", async function (options) {
      await click.call(this, options);
      const error = Error("Fixture transport failure after dispatch");
      error.name = "TimeoutError";
      throw error;
    });
    try {
      const result = await submitPost({
        page, dialog, caption: "Nội dung snapshot", images: [], destination,
        verifyDestination: () => {}, beforeSubmit: () => "send",
      });
      assert.deepEqual(result, { state: "unknown", reason: "submit_unknown", halt: true });
      assert.equal(forcedError.mock.callCount(), 1);
      assert.equal(await page.evaluate(() => window.clicks), 1);
    } finally {
      forcedError.mock.restore();
      await handle.dispose();
    }
  });

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-publish-"));
  let db = openWorkspace(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const post = db.prepare("SELECT id FROM posts").get().id;
  db.prepare("UPDATE posts SET body='snapshot' WHERE id=?").run(post);
  const directory = groupDirectory(db);
  const groups = [1, 2].map((n) => directory.upsert({
    label: "Group " + n, url: "https://facebook.com/groups/" + n, folder: "",
  }));
  groups.forEach((id, i) => db.prepare("INSERT INTO post_groups VALUES(?,?,?)").run(post, id, i));
  return { post, dir, groups, get db() { return db; }, reopen() { db.close(); db = openWorkspace(dir); } };
}

test("Click-only completion advances the queue and is never resent after reopening", async (t) => {
  const env = workspace(t);
  let now=Date.now()+1000;
  let queue = queueService(env.db, env.dir, undefined, ()=>now);
  const run = queue.create(env.post, false, "publish").id;
  const calls = [];
  const poster = { browserState: async () => "authenticated",
    runPost: async ({ groups, beforeSubmit, onProgress }) => {
      assert.equal(beforeSubmit(), "send");
      calls.push(groups[0]);
      onProgress({ state: "submit_clicked" });
    },
  };
  await queueWorker(queue, poster, env.dir).kick();
  assert.equal(calls.length, 1);
  now+=180000;
  await queueWorker(queue, poster, env.dir).kick();
  assert.equal(calls.length, 2);
  env.reopen();
  queue = queueService(env.db, env.dir, undefined, ()=>now);
  queue.recover();
  await queueWorker(queue, poster, env.dir).kick();
  assert.equal(calls.length, 2);
  const detail = queue.history.detail(run);
  assert.deepEqual(detail.targets.map(({ status }) => status), ["submit_clicked","submit_clicked"]);
  assert.equal(detail.status, "completed");
  assert.equal(detail.events.filter((row) => row.event_code === "submit_clicked").length, 2);
  assert.throws(() => queue.retry(run, [detail.targets[0].id], true));
});

test("A durable sending marker becomes unknown on restart and is not automatically retried", (t) => {
  const env = workspace(t);
  let queue = queueService(env.db, env.dir);
  const run = queue.create(env.post, false, "publish").id;
  const target = queue.next();
  assert.equal(queue.claim(target), true);
  assert.equal(queue.beginSubmit(target), "send");
  assert.equal(queue.beginSubmit(target), "stop");
  env.reopen();
  queue = queueService(env.db, env.dir);
  queue.recover();
  assert.equal(queue.history.detail(run).targets[0].status, "unknown");
  assert.equal(queue.next(), undefined);
  assert.throws(() => queue.retry(run, [target.id]));
  queue.resume(run);
  assert.equal(queue.next(),undefined);
  const due=env.db.prepare("SELECT post_after FROM browser_job_state").get().post_after;
  queue=queueService(env.db,env.dir,undefined,()=>due);
  assert.notEqual(queue.next().id, target.id);
  assert.equal(queue.history.detail(run).targets[0].attempt_count, 1);
  assert.equal(queue.confirm(run, target.id), true);
  assert.equal(queue.confirm(run, target.id), false);
  const confirmed = queue.history.detail(run);
  assert.equal(confirmed.targets[0].status, "confirmed_posted");
  assert.equal(confirmed.targets[0].prepared_at, null);
  assert.ok(confirmed.targets[0].confirmed_at >= confirmed.targets[0].submitted_at);
  assert.equal(confirmed.events.filter((row) => row.event_code === "confirmed_posted" && row.actor === "user").length, 1);
});

test("Stopping before submit holds the target; stopping during submit persists the observed result", async (t) => {
  const env = workspace(t);
  const queue = queueService(env.db, env.dir);
  const first = queue.create(env.post, false, "publish").id;
  let attempts = 0;
  const poster = { browserState: async () => "authenticated",
    runPost: async ({ beforeSubmit, onProgress }) => {
      if (attempts++ === 0) queue.pause(first);
      const decision = beforeSubmit();
      if (decision !== "send") return onProgress({ state: decision });
      queue.cancel(first);
      assert.equal(queue.history.detail(first).targets[0].status, "sending");
      onProgress({ state: "submit_clicked" });
    },
  };
  const worker = queueWorker(queue, poster, env.dir);
  await worker.kick();
  assert.deepEqual(queue.history.detail(first).targets.map((row) => row.status), ["queued", "queued"]);
  queue.resume(first);
  await worker.kick();
  assert.deepEqual(queue.history.detail(first).targets.map((row) => row.status), ["submit_clicked","cancelled"]);
  assert.equal(attempts, 2);
});

test("Schedule authorization is copied into the run; old scheduling defaults to prepare", (t) => {
  const env = workspace(t);
  const queue = queueService(env.db, env.dir);
  const input = { postId: env.post, groupIds: env.groups, dueAt: Date.now() + 60_000 };
  for (const mode of [undefined, "publish"]) {
    const schedule = saveSchedule(env.db, { ...input, mode });
    assert.equal(queue.run(queue.enqueueSchedule(schedule)).mode, mode ?? "prepare");
  }
});

test("Migration 5 preserves old schedules, prepared targets and their events without authorizing publication", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-publish-v4-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const old = new DatabaseSync(path.join(dir, "facebook-tools.db"));
  for (const file of ["schema.sql", "post-groups.sql", "chrome-groups.sql"])
    old.exec(fs.readFileSync(path.join(__dirname, "../electron/storage", file), "utf8"));
  old.exec(`
    INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES
      (1,'base',0,'schema'),(2,'source',0,'fresh_install'),(3,'groups',0,'schema'),(4,'chrome',0,'schema');
    INSERT INTO facebook_accounts(id,created_at,updated_at) VALUES(1,0,0);
    INSERT INTO posts(id,created_at,updated_at) VALUES('post',0,0);
    INSERT INTO schedules(id,post_id,title_snapshot,body_snapshot,images_snapshot_json,due_at,timezone,created_at,updated_at)
      VALUES('old-schedule','post','old','text','[]',10,'Asia/Ho_Chi_Minh',0,0);
    INSERT INTO runs(id,title_snapshot,body_snapshot,images_snapshot_json,created_at)
      VALUES('old-run','old','text','[]',0);
    INSERT INTO run_targets(id,run_id,name_snapshot,url_snapshot,status,started_at,prepared_at)
      VALUES('target','old-run','Group','https://www.facebook.com/groups/1','prepared',0,1);
    INSERT INTO activity_logs(run_id,target_id,event_code,actor,occurred_at)
      VALUES('old-run','target','prepared','system',1);
  `);
  old.close();
  const db = openWorkspace(dir);
  try {
    const detail = queueService(db, dir).history.detail("old-run");
    assert.equal(detail.mode, "prepare");
    assert.equal(detail.targets[0].status, "prepared");
    assert.equal(detail.targets[0].submitted_at, null);
    assert.equal(detail.events[0].event_code, "prepared");
    assert.equal(db.prepare("SELECT mode FROM schedules").get().mode, "prepare");
    assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
  } finally { db.close(); }
});
