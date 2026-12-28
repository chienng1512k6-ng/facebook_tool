const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { openWorkspace } = require("../electron/storage/connection");
const { groupDirectory } = require("../electron/storage/group-directory");
const {
  parse,
  classify,
  saveImport,
} = require("../electron/storage/group-import");
const { saveSchedule, snapshotRun } = require("../electron/storage/snapshots");

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-import-"));
  const db = openWorkspace(dir);
  db.prepare("INSERT INTO group_categories(id,name,color,position,created_at,updated_at) VALUES(?,?,?,?,0,0)")
    .run("fixture-category","Danh muc thu","#2563eb",0);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { db, dir };
}

test("Bulk restore touches only archived IDs and preserves links, category and source", (t) => {
  const { db } = workspace(t);
  const dir = groupDirectory(db);
  const folder = db.prepare("SELECT id FROM group_categories LIMIT 1").get().id;
  const [first, second, untouched, active] = [1, 2, 3, 4].map((n) =>
    dir.upsert({ label: "Nhóm " + n, folder, url: "https://facebook.com/groups/restore-" + n }));
  const post = db.prepare("SELECT id FROM posts LIMIT 1").get().id;
  db.prepare("INSERT INTO post_groups VALUES(?,?,0)").run(post, first);
  db.prepare("INSERT INTO chrome_joined_groups VALUES(?,?,?)").run(first, "Nguồn cũ", 123);
  dir.batch({ kind: "default", ids: [first, active], value: true });
  dir.batch({ kind: "archive", ids: [first, second, untouched] });
  assert.throws(() => dir.batch({ kind: "restore", ids: [first, " "] }));
  assert.equal(dir.page({ archived: true }).total, 3);
  assert.equal(dir.batch({ kind: "restore", ids: [second, first, first, active, "deleted"] }), 2);
  assert.equal(dir.batch({ kind: "restore", ids: [first] }), 0);
  assert.deepEqual(dir.ids({ archived: true }), [untouched]);
  const rows = dir.page().rows;
  const restored = rows.find((row) => row.id === first);
  assert.equal(restored.folder, folder);
  assert.equal(restored.confirmed_source, "Nguồn cũ");
  assert.equal(restored.enabled, false);
  assert.equal(rows.find((row) => row.id === active).enabled, true);
  assert.equal(db.prepare("SELECT group_id FROM post_groups WHERE post_id=?").get(post).group_id, first);
});

test("Import formats: UTF-8, quotes, same name, missing identity and malformed sources", (t) => {
  const { db } = workspace(t);
  const rows = parse(
    '\ufeffname,url,group_id,joined_at\r\n"Nhóm, ""Việt""",https://m.facebook.com/groups/123?ref=x,123,2024-01-01\r\n"Nhóm, ""Việt""",https://facebook.com/groups/456,456,\r\nTên thiếu,,789,\r\n',
    "csv",
  );
  assert.equal(rows[0].name, 'Nhóm, "Việt"');
  assert.equal(rows[0].joinedAt, "2024-01-01");
  assert.deepEqual(classify(db, rows).counts, {
    new: 2,
    update: 0,
    existing: 0,
    duplicate: 0,
    error: 0,
    pending: 1,
  });
  assert.equal(
    classify(
      db,
      parse(
        "https://www.facebook.com/groups/123/\nhttps://m.facebook.com/groups/123?ref=1\nhttps://example.org/groups/123",
        "urls",
      ),
    ).counts.duplicate,
    1,
  );
  const exported = parse(
    JSON.stringify({
      groups_joined: [
        { name: "Tên chưa có địa chỉ", timestamp: 23 },
        { name: "Có URL", url: "https://facebook.com/groups/another" },
      ],
    }),
    "json",
  );
  assert.equal(exported[0].joinedAt, null);
  assert.equal(classify(db, exported).counts.pending, 1);
  assert.throws(() => parse('{"oops":', "json"));
  assert.throws(() => parse('{"posts":[{"title":"not group"}]}', "json"));
  assert.throws(() => parse('name,url\n"bad', "csv"));
  assert.equal(
    parse("name,url\nNhóm", "csv")[0].error,
    "Dòng không đúng định dạng.",
  );
  const unsafe = parse(
    '[{"id":9999999999999999999,"url":"https://facebook.com/groups/one"}]',
    "json",
  );
  assert.ok(unsafe[0].error);
});

test("Merge preserves relationships, archived state, URL and default selection", (t) => {
  const { db } = workspace(t),
    dir = groupDirectory(db);
  const folder = db.prepare("SELECT id FROM group_categories LIMIT 1").get().id;
  const id = dir.upsert({
    label: "Tên cũ",
    url: "https://facebook.com/groups/123",
    folder,
  });
  dir.batch({kind:'default',ids:[id],value:true});
  const postId = db.prepare("SELECT id FROM posts").get().id;
  db.prepare("UPDATE posts SET body='Bản chụp' WHERE id=?").run(postId);
  db.prepare("INSERT INTO post_groups VALUES(?,?,0)").run(postId, id);
  const schedule = saveSchedule(db, {
    postId,
    groupIds: [id],
    dueAt: Date.now() + 60000,
  });
  const queued = snapshotRun(db, schedule);
  const source = parse(
    JSON.stringify([
      {
        name: "Tên mới",
        id: "123",
        url: "https://www.facebook.com/groups/alias",
      },
      { name: "Tên mới", id: "456", url: "https://facebook.com/groups/456" },
    ]),
    "json",
  );
  assert.equal(saveImport(db, source).counts.update, 1);
  const g = db.prepare("SELECT * FROM facebook_groups WHERE id=?").get(id);
  assert.equal(g.category_id, folder);
  assert.equal(g.selected, 1);
  assert.equal(g.canonical_url, "https://www.facebook.com/groups/123");
  assert.equal(
    db.prepare("SELECT group_id FROM post_groups").get().group_id,
    id,
  );
  assert.equal(
    db.prepare("SELECT group_id FROM schedule_groups").get().group_id,
    id,
  );
  assert.equal(
    db
      .prepare("SELECT name_snapshot FROM run_targets WHERE run_id=?")
      .get(queued).name_snapshot,
    "Tên cũ",
  );
  assert.equal(
    db
      .prepare("SELECT selected FROM facebook_groups WHERE legacy_gid=?")
      .get("456").selected,
    0,
  );
  assert.equal(saveImport(db, source).counts.existing, 2);
  dir.batch({ ids: [id], kind: "archive" });
  saveImport(db, parse('[{"name":"Đổi tiếp","id":"123"}]', "json"));
  assert.notEqual(
    db.prepare("SELECT archived_at FROM facebook_groups WHERE id=?").get(id)
      .archived_at,
    null,
  );
});

for (const size of [3000, 10000])
  test("Worker import, search and pagination at " + size, async (t) => {
    const { db, dir } = workspace(t);
    const file = path.join(dir, "groups.json");
    fs.writeFileSync(
      file,
      JSON.stringify(
        Array.from({ length: size }, (_, i) => ({
          name: "Đồng Nai " + i,
          url: "https://facebook.com/groups/" + (10000 + i),
        })),
      ),
    );
    const worker = new Worker(path.resolve("electron/group-import-worker.js"), {
      workerData: { dbFile: path.join(dir, "facebook-tools.db") },
    });
    let stopped = false;
    const stop = async () => {
      if (!stopped) {
        stopped = true;
        await worker.terminate();
      }
    };
    t.after(stop);
    let id = 0;
    const request = (action, input) =>
      new Promise((resolve, reject) => {
        const key = ++id;
        const handler = (message) => {
          if (message.id !== key) return;
          worker.off("message", handler);
          if (message.error) reject(Error(message.error));
          else resolve(message.result);
        };
        worker.on("message", handler);
        worker.postMessage({ id: key, action, input });
      });
    try {
      let started = performance.now();
      const preview = await request("preview", { format: "json", file });
      const previewMs = performance.now() - started;
      assert.equal(preview.counts.new, size);
      const page = await request("page", {
        token: preview.token,
        status: "new",
        page: 2,
      });
      assert.equal(page.rows.length, 50);
      let maxLag = 0,
        last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        maxLag = Math.max(maxLag, now - last - 10);
        last = now;
      }, 10);
      started = performance.now();
      const outcome = await request("commit", { token: preview.token }).finally(
        () => clearInterval(timer),
      );
      const commitMs = performance.now() - started;
      assert.equal(outcome.counts.new, size);
      assert.equal(
        (await request("preview", { format: "json", file })).counts.existing,
        size,
      );

      const directory = groupDirectory(db);
      const timings = [];
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        const reply = await request("directory-page", {
          query: "dong nai",
          page: i,
          size: 100,
        });
        assert.equal(reply.total, size);
        assert.equal(reply.rows.length, 100);
        assert.ok(reply.rows.every((g) => !g.enabled));
        timings.push(performance.now() - start);
      }
      timings.sort((a, b) => a - b);
      const plan = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM facebook_groups WHERE account_id=1 AND archived_at IS NULL ORDER BY position,id LIMIT 100",
        )
        .all();
      assert.ok(plan.some((row) => row.detail.includes("groups_active")));
      const first = directory.page({ page: 0 }).rows,
        second = directory.page({ page: 1 }).rows;
      assert.equal(new Set([...first, ...second].map((g) => g.id)).size, 100);
      const folder = db
        .prepare("SELECT id FROM group_categories LIMIT 1")
        .get().id;
      assert.equal(
        directory.batch({
          ids: [first[0].id, second[0].id],
          kind: "category",
          value: folder,
        }),
        2,
      );
      assert.equal(directory.page({ category: folder }).total, 2);
      t.diagnostic(
        JSON.stringify({
          size,
          previewMs: previewMs.toFixed(1),
          commitMs: commitMs.toFixed(1),
          p95SearchMs: timings[18].toFixed(1),
          maxMainTimerLagMs: maxLag.toFixed(1),
        }),
      );
    } finally {
      await stop();
    }
  });

test("Bulk archives and import commits are atomic when a schedule or insert blocks a row", (t) => {
  const { db } = workspace(t),
    directory = groupDirectory(db);
  const safe = directory.upsert({
    label: "Nhóm an toàn",
    url: "https://facebook.com/groups/123",
    folder: "",
  });
  const used = directory.upsert({
    label: "Nhóm thuộc lịch",
    url: "https://facebook.com/groups/456",
    folder: "",
  });
  const postId = db.prepare("SELECT id FROM posts").get().id;
  db.prepare("UPDATE posts SET body='Bản lịch' WHERE id=?").run(postId);
  saveSchedule(db, { postId, groupIds: [used], dueAt: Date.now() + 60000 });
  assert.throws(
    () => directory.batch({ ids: [safe, used], kind: "archive" }),
    /Không nhóm nào/,
  );
  assert.equal(directory.page({ archived: true }).total, 0);
  db.exec(`CREATE TEMP TRIGGER test_import_failure BEFORE INSERT ON facebook_groups
    WHEN NEW.canonical_url LIKE '%/fail' BEGIN SELECT RAISE(ABORT,'test failure'); END`);
  assert.throws(() =>
    saveImport(
      db,
      parse(
        "https://facebook.com/groups/ok\nhttps://facebook.com/groups/fail",
        "urls",
      ),
    ),
  );
  assert.equal(directory.page().total, 2);
});
