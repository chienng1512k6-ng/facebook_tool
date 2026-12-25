const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright");
const { workspaceService } = require("../electron/storage/service");

test(
  "Electron starts with interrupted queue held and previous results intact",
  { skip: !process.env.FT_SMOKE },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-queue-restart-"));
    let app;
    t.after(async () => {
      await app?.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    fs.writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({
        caption: "Ảnh chụp bất biến",
        groups: ["Đã chuẩn bị", "Cần kiểm tra", "Còn chờ"].map((label, i) => ({
          id: "g" + i,
          label,
          url: "https://facebook.com/groups/fixture" + i,
        })),
      }),
    );
    const fixture = workspaceService(dir);
    let runId;
    try {
      const post = fixture.posts.list()[0];
      fixture.posts.save(post.id, { title: "Bản tin cuối tuần" });
      runId = fixture.queue.create(post.id).id;
      const task = fixture.queue.next();
      fixture.queue.claim(task);
      fixture.queue.finish(task, "prepared", null);
      fixture.queue.confirm(runId, task.id);
      fixture.queue.claim(fixture.queue.next());
    } finally {
      fixture.close();
    }
    const launch = () =>
      _electron.launch({ args: [".", "--user-data-dir=" + dir] });
    for (let boot = 0; boot < 2; boot++) {
      app = await launch();
      const page = await app.firstWindow();
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "Hàng đợi", exact: true })
        .click();
      await page
        .getByText("Bản tin cuối tuần", { exact: true })
        .waitFor({ timeout: 6000 });
      const run = await page.evaluate((id) => window.api.runDetail(id), runId);
      assert.equal(run.status, "interrupted");
      assert.deepEqual(
        run.targets.map((t) => [t.status, t.attempt_count]),
        [
          ["confirmed_posted", 1],
          ["interrupted", 1],
          ["queued", 0],
        ],
      );
      assert.equal(
        run.events.filter((e) => e.event_code === "confirmed_posted").length,
        1,
      );
      assert.equal(
        await page.evaluate(() => window.api.browserState()),
        "closed",
      );
      if (boot === 0 && process.env.FT_PHASE5_SHOTS) {
        fs.mkdirSync(process.env.FT_PHASE5_SHOTS, { recursive: true });
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
        );
        await page.screenshot({
          path: path.join(process.env.FT_PHASE5_SHOTS, "hang-doi.png"),
        });
      }
      await app.close();
      app = null;
    }
  },
);
