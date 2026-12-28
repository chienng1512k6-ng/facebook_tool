const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { openWorkspace } = require("../electron/storage/connection");
const { workspaceService } = require("../electron/storage/service");
const { postsRepository } = require("../electron/storage/posts");
const { groupDirectory } = require("../electron/storage/group-directory");
const { queueService } = require("../electron/storage/queue-service");
const { saveSchedule } = require("../electron/storage/snapshots");
const { deleteRecords } = require("../electron/storage/deletion");

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-post-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-post-history-"));
  const storage = workspaceService(dir), db = openWorkspace(dir);
  t.after(() => {
    db.close(); storage.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const group = storage.directory.upsert({
    label: "Nhóm thử", url: "https://facebook.com/groups/posthistory", folder: "",
  });
  const post = storage.posts.create();
  storage.posts.save(post, { title: "Bài gốc", body: "Nội dung gốc", groupIds: [group] });
  return { dir, storage, db, group, post };
}

function schedule(db, post, group) {
  return saveSchedule(db, { postId: post, groupIds: [group], dueAt: Date.now() + 60000 });
}

test("Deleting a scheduled post keeps history, confirmation, steps, images, schedule and statistics after reopening", async (t) => {
  const { dir, storage, db, group, post } = fixture(t);
  const [image] = await storage.images.add([path.resolve("icon.svg.png")], post);
  const id = schedule(db, post, group), run = storage.queue.enqueueSchedule(id);
  const target = storage.queue.next();
  storage.queue.claim(target);
  storage.queue.trace(target, "fixture", "ok", null, { fixture: true });
  storage.queue.finish(target, "prepared", null);
  storage.queue.confirm(run, target.id);
  const before = storage.queue.history.detail(run), list = storage.queue.history.list();
  const oldSchedule = storage.schedules.detail(id), dashboard = storage.dashboard(7);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
  assert.throws(() => storage.posts.get(post), /Không tìm thấy bài viết/);
  assert.deepEqual(storage.queue.history.detail(run), { ...before, source_post_id: null });
  assert.deepEqual(storage.queue.history.list(), list);
  assert.deepEqual(storage.schedules.detail(id), { ...oldSchedule, post_id: null });
  const afterDashboard = storage.dashboard(7);
  assert.deepEqual({ ...afterDashboard.counts }, { ...dashboard.counts, drafts: dashboard.counts.drafts - 1 });
  assert.deepEqual({ ...afterDashboard, counts: dashboard.counts }, dashboard);
  assert.ok(fs.existsSync(image.path));
  assert.equal(deleteRecords(db, "schedules", [id])[0].status, "blocked");
  assert.throws(() => storage.queue.enqueueSchedule(id));
  assert.throws(() => db.prepare("UPDATE runs SET body_snapshot='changed' WHERE id=?").run(run), /immutable/);
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  const reopened = workspaceService(dir);
  try {
    assert.deepEqual(reopened.queue.history.detail(run), { ...before, source_post_id: null });
    assert.deepEqual(reopened.schedules.detail(id), { ...oldSchedule, post_id: null });
  } finally { reopened.close(); }
});

for (const outcome of ["failed", "cancelled"])
  test("A scheduled post can be deleted after its run is " + outcome, (t) => {
    const { storage, db, group, post } = fixture(t);
    const run = storage.queue.enqueueSchedule(schedule(db, post, group));
    const target = storage.queue.next();
    storage.queue.claim(target);
    storage.queue.finish(target, outcome, outcome === "failed" ? "fill_failed" : null);
    assert.equal(storage.queue.run(run).status, outcome);
    const before = storage.queue.history.detail(run);
    assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
    assert.deepEqual(storage.queue.history.detail(run), { ...before, source_post_id: null });
  });

test("An archived post with mixed scheduled results can be deleted without changing those results", (t) => {
  const { storage, db, group, post } = fixture(t);
  const other = storage.directory.upsert({ label: "Other", url: "https://facebook.com/groups/otherhistory", folder: "" });
  const id = saveSchedule(db, { postId: post, groupIds: [group, other], dueAt: Date.now() + 60000 });
  const run = storage.queue.enqueueSchedule(id), first = storage.queue.next();
  storage.queue.claim(first); storage.queue.finish(first, "prepared", null);
  const second = storage.queue.next();
  storage.queue.claim(second); storage.queue.finish(second, "failed", "fill_failed");
  assert.equal(storage.queue.run(run).status, "partial_failed");
  db.prepare("UPDATE posts SET status='archived' WHERE id=?").run(post);
  const before = storage.queue.history.detail(run);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
  assert.deepEqual(storage.queue.history.detail(run), { ...before, source_post_id: null });
});

for (const kind of ["manual", "scheduled"])
  for (const state of ["queued", "running", "paused", "interrupted"])
    test("Post deletion protects a " + kind + " run that is " + state, (t) => {
      const { storage, db, group, post } = fixture(t);
      const run = kind === "manual"
        ? storage.queue.create(post).id
        : storage.queue.enqueueSchedule(schedule(db, post, group));
      if (state === "paused") storage.queue.pause(run);
      if (["running", "interrupted"].includes(state)) {
        const target = storage.queue.next();
        storage.queue.claim(target);
        if (state === "interrupted") storage.queue.finish(target, "interrupted", "session_unavailable");
      }
      assert.equal(storage.queue.run(run).status, state);
      const before = storage.queue.history.detail(run);
      const result = deleteRecords(db, "posts", [post])[0];
      assert.equal(result.status, "blocked");
      assert.match(result.reasons.join(" "), /Mở Hàng đợi/);
      assert.deepEqual(storage.queue.history.detail(run), before);
      assert.equal(storage.posts.get(post).id, post);
    });

test("Pending and missed schedules block deletion, cancelled schedules are retained without the post", (t) => {
  const { storage, db, group, post } = fixture(t);
  const id = schedule(db, post, group);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "blocked");
  db.prepare("UPDATE schedules SET status='missed' WHERE id=?").run(id);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "blocked");
  storage.schedules.cancel(id);
  const before = storage.schedules.detail(id);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
  assert.deepEqual(storage.schedules.detail(id), { ...before, post_id: null });
});

test("Unresolved targets block deletion even if the parent run has a terminal status", (t) => {
  const { storage, db, post } = fixture(t);
  const run = storage.queue.create(post, false, "publish").id;
  const target = storage.queue.next();
  storage.queue.claim(target);
  storage.queue.beginSubmit(target);
  storage.queue.finish(target, "unknown", "submit_unknown");
  db.prepare("UPDATE runs SET status='completed' WHERE id=?").run(run);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "blocked");
});

test("A dispatched schedule with no run is protected instead of silently detached", (t) => {
  const { db, group, post } = fixture(t);
  const id = schedule(db, post, group);
  db.prepare("UPDATE schedules SET status='dispatched' WHERE id=?").run(id);
  const result = deleteRecords(db, "posts", [post])[0];
  assert.equal(result.status, "blocked");
  assert.match(result.reasons.join(" "), /không tìm thấy lượt/);
});

test("Bulk post deletion reports mixed results and rolls back history links on an unexpected failure", (t) => {
  const { storage, db, group, post } = fixture(t);
  const id = schedule(db, post, group), run = storage.queue.enqueueSchedule(id);
  storage.queue.cancel(run);
  const blocked = storage.posts.create();
  storage.posts.save(blocked, { body: "Pending" });
  schedule(db, blocked, group);
  const fail = storage.posts.create();
  db.exec(`CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON posts
    WHEN OLD.id='${fail}' BEGIN SELECT RAISE(ABORT,'fixture_failure'); END`);
  assert.throws(() => deleteRecords(db, "posts", [post, fail]), /fixture_failure/);
  assert.equal(storage.queue.run(run).source_post_id, post);
  assert.equal(storage.schedules.detail(id).post_id, post);
  assert.equal(storage.posts.get(post).id, post);
  assert.deepEqual(deleteRecords(db, "posts", [post, blocked, "missing"]).map(r => r.status),
    ["deleted", "blocked", "missing"]);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

// Build the previous on-disk schema from its real SQL migrations, before v9.
function legacyV8(dir) {
  const db = new DatabaseSync(path.join(dir, "facebook-tools.db"));
  db.exec("PRAGMA foreign_keys=ON");
  const sql = name => db.exec(fs.readFileSync(path.join(__dirname, "../electron/storage", name), "utf8"));
  sql("schema.sql"); sql("post-groups.sql"); sql("chrome-groups.sql"); sql("publish.sql");
  const steps = `CREATE TABLE execution_steps (
    id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, target_id TEXT NOT NULL,
    attempt INTEGER NOT NULL, step TEXT NOT NULL,
    result TEXT NOT NULL CHECK(result IN ('waiting','ok','failed','skipped')),
    reason TEXT, structure TEXT CHECK(structure IS NULL OR json_valid(structure)),
    occurred_at INTEGER NOT NULL,
    FOREIGN KEY(run_id,target_id) REFERENCES run_targets(run_id,id) ON DELETE RESTRICT
  ) STRICT; CREATE INDEX execution_steps_run ON execution_steps(run_id,id);`;
  db.exec(steps);
  for (const [name, version] of [["reconcile.sql", 6], ["submit-clicked.sql", 7]]) {
    sql(name); db.exec(steps);
    db.exec(`DROP TABLE execution_steps_v${version}; DROP TABLE activity_logs_v${version}; DROP TABLE run_targets_v${version};`);
  }
  const marker = db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(?,?,0,?)");
  for (let version = 1; version <= 8; version++) marker.run(version, "legacy-" + version, version === 2 ? "fresh_install" : "schema");
  db.exec("INSERT INTO facebook_accounts(id,created_at,updated_at) VALUES(1,0,0)");
  return db;
}

test("Migration 9 preserves populated v8 schedules, targets, snapshots and immutable triggers, and runs once", (t) => {
  const dir = temporary(t), old = legacyV8(dir);
  // Give the current fixture helpers their required columns while seeding.
  old.exec(fs.readFileSync(path.join(__dirname,"../electron/storage/browser-jobs.sql"),"utf8"));
  old.exec("ALTER TABLE runs ADD COLUMN expected_page_id TEXT; ALTER TABLE schedules ADD COLUMN expected_page_id TEXT");
  const posts = postsRepository(old), queue = queueService(old, dir);
  const group = groupDirectory(old).upsert({ label: "Legacy", url: "https://facebook.com/groups/legacy", folder: "" });
  const post = posts.create(); posts.save(post, { body: "Legacy snapshot", groupIds: [group] });
  const id = schedule(old, post, group), pending = schedule(old, post, group);
  const run = queue.enqueueSchedule(id), target = queue.next();
  queue.claim(target); queue.trace(target, "legacy", "ok"); queue.finish(target, "prepared", null);
  const before = queue.history.detail(run);
  const schedules = old.prepare("SELECT * FROM schedules ORDER BY id").all();
  const groups = old.prepare("SELECT * FROM schedule_groups ORDER BY schedule_id").all();
  assert.equal(old.prepare("PRAGMA table_info(schedules)").all().find(c => c.name === "post_id").notnull, 1);
  old.exec(`DROP TRIGGER immutable_run_post_delay; ALTER TABLE runs DROP COLUMN expected_page_id;
    ALTER TABLE schedules DROP COLUMN expected_page_id; ALTER TABLE runs DROP COLUMN post_delay;
    ALTER TABLE schedules DROP COLUMN post_delay; DROP TABLE page_join_targets;
    DROP TABLE page_join_batches; DROP TABLE browser_job_state;`);
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openWorkspace(dir);
    try {
      assert.deepEqual(queueService(db, dir).history.detail(run), before);
      assert.deepEqual(db.prepare("SELECT * FROM schedules ORDER BY id").all(), schedules);
      assert.deepEqual(db.prepare("SELECT * FROM schedule_groups ORDER BY schedule_id").all(), groups);
      assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations WHERE version=9").get().n, 1);
      assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.throws(() => db.prepare("UPDATE runs SET schedule_id=NULL WHERE id=?").run(run), /immutable/);
      assert.equal(deleteRecords(db, "posts", [post])[0].status, "blocked");
      if (i === 1) {
        assert.equal(deleteRecords(db, "schedules", [pending])[0].status, "deleted");
        assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
        assert.deepEqual(queueService(db, dir).history.detail(run), { ...before, source_post_id: null });
      }
    } finally { db.close(); }
  }
});

test("Failed migration 9 rolls back the old schema, index, data and migration marker together", (t) => {
  const dir = temporary(t), old = legacyV8(dir);
  old.exec(`CREATE TRIGGER reject_v9 BEFORE INSERT ON schema_migrations
    WHEN NEW.version=9 BEGIN SELECT RAISE(ABORT,'fixture_migration_failure'); END`);
  old.close();
  assert.throws(() => openWorkspace(dir), /fixture_migration_failure/);
  const db = new DatabaseSync(path.join(dir, "facebook-tools.db"));
  try {
    assert.equal(db.prepare("PRAGMA table_info(schedules)").all().find(c => c.name === "post_id").notnull, 1);
    assert.equal(db.prepare("PRAGMA foreign_key_list(schedules)").all().find(f => f.from === "post_id").on_delete, "RESTRICT");
    assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations").get().n, 8);
    assert.ok(db.prepare("SELECT name FROM sqlite_schema WHERE name='schedules_post'").get());
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});
