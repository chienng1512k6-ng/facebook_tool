const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { openWorkspace } = require("../electron/storage/connection");
const { queueService } = require("../electron/storage/queue-service");
const { queueWorker } = require("../electron/queue-worker");
const { workspaceService } = require("../electron/storage/service");
const { saveSchedule } = require("../electron/storage/snapshots");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-queue-"));
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    JSON.stringify({
      caption: "Bản chụp gốc",
      groups: ["Hà Nội", "Đà Nẵng", "Huế"].map((label, i) => ({
        id: "g" + i,
        label,
        url: "https://facebook.com/groups/test" + i,
      })),
    }),
  );
  let db = openWorkspace(dir);
  const id = db.prepare("SELECT id FROM posts WHERE is_current=1").get().id;
  db.prepare("UPDATE posts SET title='Bản tin' WHERE id=?").run(id);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    dir,
    id,
    get db() {
      return db;
    },
    get queue() {
      return queueService(db, dir);
    },
    reopen() {
      db.close();
      db = openWorkspace(dir);
    },
  };
}
function adapter(
  runPost = async ({ onProgress }) => onProgress({ state: "ready" }),
) {
  return { browserState: async () => "authenticated", runPost };
}

test("Prepared tabs pause at five and resume only after a tab is closed", async t => {
  const f=fixture(t), q=f.queue;
  const second=workspaceService(f.dir);
  let clone;
  try { clone=second.posts.create({sourceId:f.id}); } finally { second.close(); }
  const first=q.create(f.id).id, next=q.create(clone).id;
  const tabs=[];
  const worker=queueWorker(q,adapter(async ({registerTab,onProgress})=>{
    const tab={closed:false,isClosed(){return this.closed;},async close(){this.closed=true;}};
    tabs.push(tab);
    registerTab(tab);
    onProgress({state:"ready"});
  }),f.dir);
  await worker.kick();
  assert.equal(tabs.length,5);
  assert.equal(q.history.detail(first).status,"completed");
  const paused=q.history.detail(next);
  assert.equal(paused.status,"paused");
  assert.ok(paused.steps.some(e=>e.reason==="prepared_tab_limit"));
  assert.equal(tabs.some(t=>t.closed),false);
  tabs[0].closed=true;
  q.resume(next);
  await worker.kick();
  assert.equal(tabs.length,6);
  assert.equal(q.history.detail(next).status,"completed");
});

test("Atomic queue insert, durable snapshot, click deduplication, and schedule uniqueness", (t) => {
  const f = fixture(t),
    q = f.queue;
  f.db.exec(
    "CREATE TEMP TRIGGER test_fail BEFORE INSERT ON run_targets WHEN NEW.position=1 BEGIN SELECT RAISE(ABORT,'injected'); END",
  );
  assert.throws(() => q.create(f.id), /injected/);
  assert.equal(q.history.list().length, 0);
  f.db.exec("DROP TRIGGER test_fail");
  const { id } = q.create(f.id);
  assert.deepEqual(q.create(f.id), { id, mode: "prepare", excluded: [], existing: true });
  assert.deepEqual(q.create(f.id, false, "publish"), { id, mode: "prepare", modeConflict: true });
  assert.equal(q.run(id).mode, "prepare");
  assert.equal(q.history.detail(id).targets.length, 3);
  const schedule = saveSchedule(f.db, {
    postId: f.id,
    groupIds: ["g0"],
    dueAt: Date.now() + 120000,
  });
  f.db.prepare("UPDATE posts SET body='Mới' WHERE id=?").run(f.id);
  const scheduled = q.enqueueSchedule(schedule);
  assert.throws(() => q.enqueueSchedule(schedule));
  assert.equal(q.history.detail(scheduled).body_snapshot, "Bản chụp gốc");
  assert.equal(q.history.detail(id).body_snapshot, "Bản chụp gốc");
  assert.equal(q.history.detail(scheduled).events.length, 1);
});

test("One worker, sequential groups, mixed outcome, explicit retry and manual confirmation", async (t) => {
  const f = fixture(t),
    q = f.queue,
    { id } = q.create(f.id);
  let calls = [],
    active = 0,
    fail = true;
  const work = queueWorker(
    q,
    adapter(async ({ groups, caption, onProgress }) => {
      assert.equal(++active, 1);
      assert.equal(caption, "Bản chụp gốc");
      calls.push(groups[0]);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      onProgress(
        groups[0].endsWith("test1") && fail
          ? { state: "failed", reason: "fill_failed" }
          : { state: "ready" },
      );
    }),
    f.dir,
  );
  const first = work.kick();
  assert.equal(first, work.kick());
  await first;
  let run = q.history.detail(id);
  assert.deepEqual(
    calls.map((url) => url.at(-1)),
    ["0", "1", "2"],
  );
  assert.equal(run.status, "partial_failed");
  const [a, b, c] = run.targets;
  assert.deepEqual(
    [a.status, b.status, c.status],
    ["prepared", "failed", "prepared"],
  );
  assert.throws(() => q.retry(id, [b.id, c.id]));
  assert.equal(q.history.target(id, b.id).status, "failed");
  assert.throws(() => q.confirm(id, b.id));
  assert.equal(q.confirm(id, a.id), true);
  assert.equal(q.confirm(id, a.id), false);
  assert.equal(
    q.history
      .detail(id)
      .events.filter(
        (e) => e.event_code === "confirmed_posted" && e.actor === "user",
      ).length,
    1,
  );
  fail = false;
  q.retry(id, [b.id]);
  await work.kick();
  run = q.history.detail(id);
  assert.deepEqual(
    run.targets.map((t) => t.attempt_count),
    [1, 2, 1],
  );
  assert.equal(run.status, "completed");
  assert.equal(
    q.history.list({ query: "đà nẵng", status: "completed" }).length,
    1,
  );
  assert.equal(q.history.list({ from: run.created_at + 1 }).length, 0);
  assert.equal(
    q.history.list({ from: run.created_at, to: run.created_at + 1 }).length,
    1,
  );
  f.reopen();
  assert.equal(f.queue.history.target(id, a.id).status, "confirmed_posted");
});

test("Pausing lets the current target finish; cancelling only stops waiting targets", async (t) => {
  const f = fixture(t),
    q = f.queue,
    { id } = q.create(f.id);
  let enter, release;
  const started = new Promise((r) => {
    enter = r;
  });
  const gate = new Promise((r) => {
    release = r;
  });
  const worker = queueWorker(
    q,
    adapter(async ({ onProgress }) => {
      enter();
      await gate;
      onProgress({ state: "ready" });
    }),
    f.dir,
  );
  const loop = worker.kick();
  await started;
  q.pause(id);
  assert.equal(q.history.detail(id).status, "paused");
  assert.equal(q.cancel(id).inFlight, true);
  assert.deepEqual(
    q.history.detail(id).targets.map((t) => t.status),
    ["running", "cancelled", "cancelled"],
  );
  release();
  await loop;
  assert.equal(q.history.detail(id).status, "partial_failed");
  assert.throws(() => q.resume(id));
});

test("Session pause, closure during execution, recovery and interrupted acknowledgement", async (t) => {
  const f = fixture(t),
    q = f.queue,
    { id } = q.create(f.id);
  let state = "login_required",
    attempts = 0;
  const poster = {
    browserState: async () => state,
    runPost: async ({ onProgress }) => {
      attempts++;
      if (attempts === 1) {
        state = "closed";
        onProgress({ state: "failed", reason: "fill_failed" });
      } else onProgress({ state: "ready" });
    },
  };
  const worker = queueWorker(q, poster, f.dir);
  await worker.kick();
  assert.equal(q.history.detail(id).status, "paused");
  assert.equal(attempts, 0);
  state = "authenticated";
  q.resume(id);
  await worker.kick();
  assert.equal(q.history.detail(id).status, "paused");
  const item = q.history.detail(id).targets[0];
  assert.equal(item.status, "interrupted");
  assert.equal(item.attempt_count, 1);
  assert.throws(() => q.retry(id, [item.id], false));
  state = "authenticated";
  q.resume(id);
  const next = q.next();
  q.claim(next);
  f.reopen();
  const recovered = f.queue;
  recovered.recover();
  assert.equal(recovered.history.detail(id).status, "interrupted");
  assert.deepEqual(
    recovered.history.detail(id).targets.map((t) => t.status),
    ["interrupted", "interrupted", "queued"],
  );
  assert.equal(recovered.next(), undefined);
  recovered.retry(id, [item.id], true);
  await queueWorker(recovered, poster, f.dir).kick();
  assert.deepEqual(
    recovered.history.detail(id).targets.map((t) => t.status),
    ["prepared", "interrupted", "prepared"],
  );
});

test("Missing snapshot image never reaches browser and active target is revalidated", async (t) => {
  const f = fixture(t);
  const storage = workspaceService(f.dir);
  try {
    const [image] = await storage.images.add(
      [path.resolve("icon.svg.png")],
      f.id,
    );
    fs.unlinkSync(image.path);
  } finally {
    storage.close();
  }
  const q = f.queue,
    { id } = q.create(f.id);
  f.db.exec("UPDATE facebook_groups SET archived_at=1 WHERE id='g1'");
  const worker = queueWorker(
    q,
    adapter(async () => assert.fail("Browser should not receive the snapshot")),
    f.dir,
  );
  await worker.kick();
  const targets = q.history.detail(id).targets;
  assert.deepEqual(
    targets.map((t) => t.error_code),
    ["image_unavailable", "invalid_group", "image_unavailable"],
  );
  assert.equal(q.history.detail(id).status, "failed");
});
