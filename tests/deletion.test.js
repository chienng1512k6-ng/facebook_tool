const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { workspaceService } = require("../electron/storage/service");
const { openWorkspace } = require("../electron/storage/connection");
const { deleteRecords } = require("../electron/storage/deletion");
const { saveSchedule, snapshotRun } = require("../electron/storage/snapshots");
const { groupDirectory } = require("../electron/storage/group-directory");
const { saveImport, parse } = require("../electron/storage/group-import");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-delete-"));
  const storage = workspaceService(dir),
    db = openWorkspace(dir);
  t.after(() => {
    db.close();
    storage.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { storage, db, dir, directory: groupDirectory(db) };
}
function add(directory, n, folder = "") {
  return directory.upsert({
    label: "Nhóm " + n,
    url: "https://facebook.com/groups/delete" + n,
    folder,
  });
}

test("Post and group deletion detach historical FKs but preserve content, snapshots, and shared media", async (t) => {
  const { storage, db, directory } = fixture(t);
  const group = add(directory, 1);
  const post = storage.posts.create();
  storage.posts.save(post, { title: "Bài gốc", body: "Bản chụp", groupIds:[group] });
  const [image] = await storage.images.add(
    [path.resolve("icon.svg.png")],
    post,
  );
  const clone = storage.posts.create({ sourceId: post });
  const run = storage.queue.create(post).id;
  const target = storage.queue.next();
  storage.queue.claim(target);
  storage.queue.finish(target, "prepared", null);
  storage.queue.confirm(run, target.id);
  const before = storage.queue.history.detail(run);
  assert.equal(deleteRecords(db, "posts", [post])[0].status, "deleted");
  assert.equal(storage.images.list(clone)[0].path, image.path);
  assert.ok(fs.existsSync(image.path));
  assert.equal(deleteRecords(db, "groups", [group])[0].status, "blocked");
  storage.posts.save(clone, { groupIds: [] });
  storage.archiveGroup(group);
  assert.equal(deleteRecords(db, "groups", [group])[0].status, "deleted");
  const after = storage.queue.history.detail(run);
  assert.equal(after.source_post_id, null);
  assert.equal(after.targets[0].group_id, null);
  assert.equal(after.targets[0].url_snapshot, before.targets[0].url_snapshot);
  assert.equal(after.targets[0].status, "confirmed_posted");
  assert.deepEqual(after.events, before.events);
  assert.equal(after.body_snapshot, before.body_snapshot);
  assert.deepEqual(after.images, before.images);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("Permanent deletion respects schedules and active targets; partial batch reports each result", (t) => {
  const { storage, db, directory } = fixture(t);
  const protectedGroup = add(directory, 1),
    unrelated = add(directory, 2);
  const post = storage.posts.create();
  storage.posts.save(post, { body: "Nội dung" });
  const schedule = saveSchedule(db, {
    postId: post,
    groupIds: [protectedGroup],
    dueAt: Date.now() + 60000,
  });
  const second = saveSchedule(db, {
    postId: post,
    groupIds: [protectedGroup],
    dueAt: Date.now() + 120000,
  });
  const run = snapshotRun(db, schedule);
  const unused = storage.posts.create();
  assert.deepEqual(
    deleteRecords(db, "posts", [post, unused, "missing"]).map((r) => r.status),
    ["blocked", "deleted", "missing"],
  );
  assert.deepEqual(
    deleteRecords(db, "schedules", [schedule, second]).map((r) => r.status),
    ["blocked", "deleted"],
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM schedule_groups WHERE schedule_id=?")
      .get(second).n,
    0,
  );
  assert.equal(storage.queue.history.detail(run).schedule_id, schedule);
  // No post_groups reference on the unrelated group, which was added after the current draft was initialized.
  storage.posts.save(post, { groupIds: [] });
  const mixed = deleteRecords(db, "groups", [protectedGroup, unrelated]);
  assert.equal(mixed[0].status, "blocked");
  assert.ok(mixed[0].reasons.some((r) => r.includes("tác vụ")));
  assert.equal(mixed[1].status, "deleted");
});

test("Category and template deletion set FKs to null, and unexpected write error rolls back whole batch", (t) => {
  const { storage, db, directory } = fixture(t);
  storage.saveLibrary({...storage.load(),folders:[{id:"fixture",name:"Danh mục thử"}],templates:[{id:"fixture-template",name:"Mẫu thử",body:"Nội dung thử"}]});
  const folder = storage.load().folders[0].id,
    template = storage.load().templates[0];
  const group = add(directory, 1, folder);
  const post = storage.posts.create({ templateId: template.id });
  assert.equal(deleteRecords(db, "categories", [folder])[0].status, "deleted");
  assert.equal(directory.page().rows.find((g) => g.id === group).folder, null);
  assert.equal(
    deleteRecords(db, "templates", [template.id])[0].status,
    "deleted",
  );
  assert.equal(storage.posts.get(post).template_id, null);
  assert.equal(storage.posts.get(post).body, template.body);
  const a = storage.posts.create(),
    b = storage.posts.create();
  db.prepare("UPDATE posts SET title=? WHERE id=?").run("trigger", b);
  db.exec(
    "CREATE TEMP TRIGGER prevent_delete BEFORE DELETE ON posts WHEN OLD.title='trigger' BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  assert.throws(() => deleteRecords(db, "posts", [a, b]), /rollback/);
  assert.equal(storage.posts.get(a).id, a);
  assert.equal(storage.posts.get(b).id, b);
  assert.throws(() => deleteRecords(db, "runs", ["fake"]));
  assert.throws(() => deleteRecords(db, "posts", [null]));
});

for (const size of [3000, 10000])
  test("Bulk delete " + size + " groups and clamp the last page", (t) => {
    const { db, directory } = fixture(t);
    const urls = Array.from(
      { length: size },
      (_, i) => "https://facebook.com/groups/remove" + i,
    ).join("\n");
    saveImport(db, parse(urls, "urls"));
    const ids = directory.ids();
    const deadline = performance.now();
    const result = deleteRecords(db, "groups", ids);
    t.diagnostic(
      "SQLite delete " +
        size +
        " groups: " +
        (performance.now() - deadline).toFixed(1) +
        " ms",
    );
    assert.equal(result.length, size);
    assert.ok(result.every((r) => r.status === "deleted"));
    assert.deepEqual(directory.page({ page: 99 }).rows, []);
    assert.equal(directory.page({ page: 99 }).page, 0);
  });
