const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const {
  scan,
  inspectDocument,
  collector,
} = require("../electron/chrome-group-collector");
const { reservedGroupPaths } = require("../electron/validation");
const inspect = (page, operation = "inspect") =>
  page.evaluate(inspectDocument, { operation, reserved: reservedGroupPaths.source });
const { browserLease } = require("../electron/browser-lease");
const { queueWorker } = require("../electron/queue-worker");
const { openWorkspace } = require("../electron/storage/connection");
const { parse, saveImport } = require("../electron/storage/group-import");
const { groupDirectory } = require("../electron/storage/group-directory");

function database(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-chrome-groups-"));
  const db = openWorkspace(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return db;
}
const counts = (n) => ({
  new: n,
  update: 0,
  existing: 0,
  error: 0,
  pending: 0,
  duplicate: 0,
});

const joinedUrl = "https://www.facebook.com/groups/joins/?nav_source=tab";
const joinedTitle = "Tất cả các nhóm bạn đã tham gia";
const joinedCards = `
  <div style="display:grid;grid-template-columns:1fr 1fr">
    <div>
      <a href="/groups/dau/?ref=thumbnail"><img alt="" width="30" height="30"></a>
      <h3><a href="/groups/dau">Tên trùng</a></h3>
      <a href="/groups/dau/?ref=cta">Xem nhóm</a><button>Menu</button>
    </div>
    <div>
      <span>Tên trùng</span><a href="/groups/1234/">Xem nhóm</a><button>Menu</button>
    </div>
  </div>`;

function joinedLayout(content) {
  return `<title>Danh sách fixture</title><button aria-label="Tài khoản">Fixture</button>
    <aside><h2>Nhóm bạn đã tham gia</h2><a href="/groups/sidebar">Nhóm thanh bên</a></aside>
    <div role="main">${content}
      <section><h2>Nhóm gợi ý</h2><a href="/groups/suggested">Nhóm gợi ý</a></section>
    </div>`;
}

test("Joins grid waits for cards, reads from the selected tab, and scrolls the document", {
  skip: !process.env.FB_BROWSER_TEST,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  const other = await browser.newPage();
  await Promise.all([page, other].map((tab) => tab.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: joinedLayout(`
      <div><div><span>${joinedTitle}</span></div><div id="cards"></div></div>
      <script>
        setTimeout(() => {
          const cards = document.getElementById("cards");
          cards.style.minHeight = "1200px";
          cards.innerHTML = ${JSON.stringify(joinedCards)};
        }, 1200);
        window.addEventListener("scroll", () => {
          const grid = document.getElementById("cards").firstElementChild;
          grid.replaceChildren();
          setTimeout(() => {
            grid.innerHTML = '<div><h3><a href="/groups/next">Nhóm tiếp theo</a></h3></div>';
          }, 1400);
        }, { once: true });
      </script>`) }))));
  await Promise.all([page.goto(joinedUrl), other.goto("https://www.facebook.com/groups/feed/")]);
  const lease = browserLease();
  const written = [];
  const progress = [];
  const service = collector({
    poster: { lease, chromePages: () => [other, page], browserState: async () => "authenticated" },
    notify: (event) => progress.push(event.status),
    wake: () => {},
    write: async (rows) => {
      written.push(...rows);
      if (written.length === 3) service.stop();
      return counts(rows.length);
    },
  });
  const [, tab] = await service.list();
  const report = await service.start(tab.id, "Fixture");
  assert.equal(report.status, "stopped", report.reason);
  assert.equal(report.tab.url, "https://www.facebook.com/groups/joins/");
  assert.equal(report.added, 3);
  assert.ok(progress.includes("waiting"));
  assert.ok(await page.evaluate(() => scrollY) > 0);
  assert.equal(await other.evaluate(() => scrollY), 0);
  assert.deepEqual(written, [
    { name: "Tên trùng", url: "https://www.facebook.com/groups/dau" },
    { name: "Tên trùng", url: "https://www.facebook.com/groups/1234" },
    { name: "Nhóm tiếp theo", url: "https://www.facebook.com/groups/next" },
  ]);
  assert.equal(lease.owner, null);
});

test("Joins merges nested candidates and diagnoses separate regions without importing", {
  skip: !process.env.FB_BROWSER_TEST,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const region = `<section aria-label="${joinedTitle}"><h2>${joinedTitle}</h2>
    <div role="grid" aria-label="${joinedTitle}" style="height:30px;overflow:auto">
      ${joinedCards}<div style="height:200px"></div>
    </div></section>`;
  await page.route("**/*", (route) => route.fulfill({
    contentType: "text/html; charset=utf-8", body: joinedLayout(region),
  }));
  await page.goto(joinedUrl);
  const nested = await inspect(page);
  assert.equal(nested.regions.length, 1);
  assert.ok(nested.candidates.some((item) => item.reason === "Cùng vùng, đã hợp nhất"));
  await inspect(page, "scroll");
  assert.ok(await page.getByRole("grid").evaluate((el) => el.scrollTop) > 0);
  await page.locator('section').first().evaluate((el) => el.after(el.cloneNode(true)));
  const lease = browserLease();
  const service = collector({
    poster: { lease, chromePages: () => [page], browserState: async () => "authenticated" },
    write: async () => assert.fail("Must not write"),
    notify: () => {},
    wake: () => {},
  });
  const [tab] = await service.list();
  const report = await service.start(tab.id, "Fixture");
  assert.equal(report.status, "error");
  assert.equal(report.diagnostic.regions, 2);
  assert.ok(report.diagnostic.headings.includes(joinedTitle));
  assert.ok(report.diagnostic.candidates.some((item) => item.reason.includes("Thanh bên")));
  assert.ok(report.diagnostic.candidates.some((item) => item.links === 4));
  assert.doesNotMatch(JSON.stringify(report), /nav_source|groups\/sidebar|Tên trùng/);
  assert.equal(lease.owner, null);
});

test(
  "Chrome fixture reads 3000 virtual rows without reading suggested links",
  { skip: !process.env.FB_BROWSER_TEST },
  async (t) => {
    const db = database(t),
      dir = groupDirectory(db);
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`
    <button aria-label="Account">Fixture Page</button>
    <section aria-label="Groups you joined" style="height:300px;overflow:auto;position:relative">
      <div style="height:30000px;position:relative"><div id="rows"></div></div>
    </section>
    <section aria-label="Suggested"><a href="https://facebook.com/groups/suggested">Suggested</a></section>
    <script>
      const list=document.querySelector('section'),rows=document.querySelector('#rows');
      function render(){
        const start=Math.floor(list.scrollTop/10);
        rows.replaceChildren(...Array.from({length:Math.min(30,3000-start)},(_,i)=>{
          const item=document.createElement('a');
          item.style='position:absolute;left:0;top:'+((start+i)*10)+'px';
          item.href='https://facebook.com/groups/mock-'+(start+i)+'?ref=fixture';
          item.textContent='Group '+(start+i);return item;
        }));
      }
      list.addEventListener('scroll',render);render();
    </script>`);
    const snapshot = await inspect(page);
    assert.equal(snapshot.regions.length, 1);
    const report = await scan({
      read: async () => (await inspect(page, "read")).rows,
      scroll: () => inspect(page, "scroll"),
      check: async () => {},
      write: async (rows) =>
        saveImport(
          db,
          parse(JSON.stringify(rows), "json"),
          undefined,
          "Fixture Page",
        ).counts,
      signal: new AbortController().signal,
      wait: () =>
        page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        ),
    });
    assert.equal(report.status, "stopped");
    assert.equal(report.added, 3000);
    assert.ok(report.duplicate > 0);
    assert.match(report.reason, /không có dữ liệu mới/);
    assert.equal(dir.page({ joined: true }).total, 3000);
    assert.equal(dir.page({ query: "suggested" }).total, 0);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) AS n FROM facebook_groups WHERE legacy_gid IS NOT NULL OR selected=1",
        )
        .get().n,
      0,
    );
    await page.setContent(
      '<section><h2>Suggested groups</h2><a href="https://facebook.com/groups/unsafe">Suggested</a></section>',
    );
    assert.equal(
      (await inspect(page)).regions
        .length,
      0,
    );
  },
);

test("Abort, read error and repeat preserve committed batches without modifying user data", async (t) => {
  const db = database(t),
    dir = groupDirectory(db),
    controller = new AbortController();
  const old = dir.upsert({
    label: "Tên người dùng",
    url: "https://facebook.com/groups/123",
    folder: "",
  });
  assert.equal(dir.page({}).rows.find(g => g.id === old).enabled, false);
  dir.batch({kind:'default',ids:[old],value:true});
  let rounds = 0;
  const input = [
    { name: "Tên khác", url: "https://m.facebook.com/groups/123/?ref=x" },
    { name: "Slug", url: "https://facebook.com/groups/slug" },
    { name: "", url: "https://facebook.com/groups/incomplete" },
  ];
  const options = {
    read: async () => input,
    scroll: async () => {},
    check: async () => {},
    write: async (rows) =>
      saveImport(db, parse(JSON.stringify(rows), "json"), undefined, "Fixture")
        .counts,
    wait: async () => {
      controller.abort();
    },
    signal: controller.signal,
  };
  const first = await scan(options);
  assert.equal(first.added, 1);
  assert.equal(first.existing, 1);
  assert.equal(first.invalid, 1);
  assert.match(first.reason, /Người dùng đã dừng/);
  const second = await scan({
    ...options,
    signal: new AbortController().signal,
    wait: async () => {},
    read: async () => {
      if (rounds++) throw Error("Lỗi tải fixture");
      return input;
    },
  });
  assert.equal(second.status, "error");
  assert.equal(second.existing, 2);
  assert.equal(second.added, 0);
  assert.equal(dir.page({ joined: true }).total, 2);
  const group = dir.page().rows.find((g) => g.id === old);
  assert.equal(group.label, "Tên người dùng");
  assert.equal(group.enabled, true);
});

test("Worker leaves pending task untouched while collector owns browser; releases after work", async () => {
  const lease = browserLease(),
    release = lease.acquire("collector");
  let pending = true,
    claimed = 0;
  const task = {
    id: "target",
    run_id: "run",
    url_snapshot: "https://www.facebook.com/groups/fixture",
  };
  const queue = {
    next: () => (pending ? task : undefined),
    claim: () => {
      pending = false;
      claimed++;
      assert.equal(lease.owner, "queue");
      return true;
    },
    run: () => ({ mode: "prepare", body_snapshot: "fixture", images_snapshot_json: "[]" }),
    validTarget: () => true,
    finish: () => {},
  };
  const poster = {
    lease,
    browserState: async () => "authenticated",
    runPost: async ({ onProgress }) => onProgress({ state: "ready" }),
  };
  const worker = queueWorker(queue, poster, os.tmpdir());
  await worker.kick();
  assert.equal(claimed, 0);
  assert.equal(pending, true);
  release();
  await worker.kick();
  assert.equal(claimed, 1);
  assert.equal(lease.owner, null);
});

test("Collector rejects a busy adapter and releases on unsupported markup", async () => {
  const lease = browserLease(),
    page = {
      url: () => "https://www.facebook.com/fixture",
      title: async () => "Fixture",
      isClosed: () => false,
      evaluate: async () => ({ account: [["fixture"]], regions: [] }),
    };
  let woken = 0;
  const service = collector({
    initialWaitMs: 0,
    poster: {
      lease,
      chromePages: () => [page],
      browserState: async () => "authenticated",
    },
    write: async () => {
      throw Error("Must not write");
    },
    notify: () => {},
    wake: () => woken++,
  });
  const [tab] = await service.list();
  const release = lease.acquire("queue");
  assert.throws(() => service.start(tab.id, "Fixture"), /đang bận/);
  release();
  const result = await service.start(tab.id, "Fixture");
  assert.equal(result.status, "error");
  assert.equal(result.read, 0);
  assert.equal(woken, 1);
  assert.equal(lease.owner, null);
});

test(
  "Electron dialog selects a mocked tab and displays SQLite results",
  { skip: !process.env.FT_SMOKE || !process.env.FB_BROWSER_TEST },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-chrome-ui-"));
    const { _electron } = require("playwright");
    const executablePath = process.env.FT_PACKAGED_EXE;
    const app = await _electron.launch({
      executablePath,
      args: [...(executablePath ? [] : ["."]), "--user-data-dir=" + dir],
    });
    t.after(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    await app.evaluate(async ({ app }) => {
      const requireLocal = process
        .getBuiltinModule("node:module")
        .createRequire(app.getAppPath() + "/package.json");
      const { chromium } = requireLocal("playwright"),
        poster = requireLocal("./electron/poster.js");
      const launch = chromium.launchPersistentContext.bind(chromium);
      const tried = [];
      chromium.launchPersistentContext = async (_dir, { channel }) => {
        tried.push(channel);
        throw new Error("Fixture: missing browser");
      };
      let unavailable;
      try { await poster.openLogin(app.getPath("userData") + "/fixture-chrome"); }
      catch (error) { unavailable = error.message; }
      if (tried.join(",") !== "chrome,msedge" || !unavailable?.includes("Chrome hoặc Edge"))
        throw new Error("Missing-browser fallback did not report a user-facing error");
      chromium.launchPersistentContext = async (dir) => {
        const context = await launch(dir, {
          channel: "chrome",
          headless: true,
          serviceWorkers: "block",
        });
        await context.route("**/*", (route) =>
          route.fulfill({
            contentType: "text/html; charset=utf-8",
            body:
              '<title>Fixture list</title><button aria-label="Account">Fixture account</button>' +
              '<section aria-label="Groups you joined"><a href="https://facebook.com/groups/fixture-slug">Nhóm fixture</a></section>' +
              (route.request().url().endsWith("/fixture-other")
                ? '<section aria-label="Groups you joined"><a href="https://facebook.com/groups/other">Nhóm khác</a></section>'
                : ""),
          }),
        );
        globalThis._groupTestChrome = context;
        return context;
      };
      await poster.openLogin(app.getPath("userData") + "/fixture-chrome");
      const context = globalThis._groupTestChrome;
      await context.addCookies([
        { name: "c_user", value: "fixture", url: "https://www.facebook.com" },
      ]);
      await context.pages()[0].goto("https://www.facebook.com/fixture-joined");
      await (
        await context.newPage()
      ).goto("https://www.facebook.com/fixture-other");
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(6000);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Nhóm Facebook", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Lấy nhóm từ Chrome", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("option", { name: /fixture-other/ })
      .waitFor({ state: "attached" });
    assert.equal(
      await dialog
        .getByRole("button", { name: "Bắt đầu đọc", exact: true })
        .isDisabled(),
      true,
    );
    await dialog
      .getByLabel("Nguồn do người dùng xác nhận")
      .fill("Fanpage fixture");
    const tabSelect = dialog.getByLabel("Tab Facebook");
    const [otherId] = await tabSelect.selectOption({
      label: "Fixture list — https://www.facebook.com/fixture-other",
    });
    await dialog.getByRole("button", { name: "Bắt đầu đọc", exact: true }).click();
    await dialog.getByText(/Vùng ứng viên: 2 · Phù hợp: 2/).waitFor();
    await dialog.getByText(/Tab đang đọc: Fixture list — https:\/\/www.facebook.com\/fixture-other/).waitFor();
    assert.equal(await tabSelect.inputValue(), otherId);
    await tabSelect.selectOption({
      label: "Fixture list — https://www.facebook.com/fixture-joined",
    });
    await dialog
      .getByRole("button", { name: "Bắt đầu đọc", exact: true })
      .click();
    await dialog.getByText(/Thêm: 1/).waitFor();
    await dialog.getByRole("button", { name: "Dừng", exact: true }).click();
    await dialog.getByText(/Người dùng đã dừng/).waitFor();
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await page.getByText("Nhóm fixture", { exact: true }).waitFor();
    await page
      .getByText("Nguồn xác nhận gần nhất: Fanpage fixture", { exact: true })
      .waitFor();
    await app.evaluate(() => globalThis._groupTestChrome.close());
  },
);
