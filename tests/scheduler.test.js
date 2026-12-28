const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openWorkspace } = require("../electron/storage/connection");
const { scheduleService } = require("../electron/storage/schedules");
const { queueService } = require("../electron/storage/queue-service");
const { postImages } = require("../electron/storage/post-images");
const { queueWorker } = require("../electron/queue-worker");
const { scheduler } = require("../electron/scheduler");
const { dashboard } = require("../electron/storage/dashboard");
const { localInstant, localParts } = require("../renderer/utils/calendar-time");

const base = Date.parse("2031-08-01T16:59:55Z");
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-scheduler-"));
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    JSON.stringify({
      caption: "Bản gốc",
      groups: [
        { id: "g1", label: "Nhóm 1", url: "https://facebook.com/groups/test1" },
        { id: "g2", label: "Nhóm 2", url: "https://facebook.com/groups/test2" },
      ],
    }),
  );
  let db = openWorkspace(dir),
    now = base;
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const postId = db.prepare("SELECT id FROM posts").get().id;
  const input = {
    postId,
    date: "2031-08-02",
    time: "00:00",
    groupIds: ["g2", "g1"],
  };
  const notifications = [];
  const clock = () => now;
  const advance = (ms) => {
    now += ms;
  };
  function connect(kick = () => {}) {
    const schedules = scheduleService(db, dir, clock),
      queue = queueService(db, dir, undefined, clock);
    const loop = scheduler({
      schedules,
      queue,
      kick,
      clock,
      emit: (e) => notifications.push(e),
    });
    return { schedules, queue, loop };
  }
  return {
    dir,
    get db() {
      return db;
    },
    postId,
    input,
    notifications,
    advance,
    clock,
    connect,
    restart() {
      db.close();
      db = openWorkspace(dir);
      return connect();
    },
  };
}

test("Schedule validation, retiming, explicit revision and cancellation preserve snapshots", async (t) => {
  const f = setup(t),
    { schedules } = f.connect();
  for (const input of [
    { date: "2031-02-29" },
    { time: "24:00" },
    { time: "23:59", date: "2031-08-01" },
    { groupIds: [] },
    { groupIds: ["g1", "g1"] },
    { groupIds: ["missing"] },
  ])
    assert.throws(() => schedules.save({ ...f.input, ...input }));
  const images = postImages(f.db, f.dir);
  const [image] = await images.add([path.resolve("icon.svg.png")], f.postId);
  const id = schedules.save(f.input);
  assert.equal(schedules.detail(id).due_at, base + 5000);
  assert.deepEqual(
    schedules.detail(id).groups.map((g) => g.id),
    ["g2", "g1"],
  );
  f.db
    .prepare("UPDATE posts SET title='Sửa nguồn',body='Đã sửa' WHERE id=?")
    .run(f.postId);
  images.setOrder([], [image.id], f.postId);
  schedules.save({ ...f.input, id, time: "00:01" });
  assert.equal(schedules.detail(id).body_snapshot, "Bản gốc");
  assert.equal(schedules.detail(id).images[0].name, "icon.svg.png");
  schedules.save({
    ...f.input,
    id,
    time: "00:01",
    body: "Bản sửa riêng",
    title: "Lịch mới",
    refreshImages: true,
    groupIds: ["g1"],
  });
  assert.equal(schedules.detail(id).body_snapshot, "Bản sửa riêng");
  assert.deepEqual(schedules.detail(id).images, []);
  assert.equal(schedules.cancel(id), true);
  assert.equal(schedules.cancel(id), false);
  assert.throws(() => schedules.save({ ...f.input, id }));
});

test("Concurrent ticks, busy worker, two due schedules and transaction rollback", async (t) => {
  const f = setup(t);
  let kicks = 0;
  const { schedules, queue, loop } = f.connect(() => {
    kicks++;
    loop.tick();
  });
  loop.tick();
  const one = schedules.save(f.input),
    two = schedules.save(f.input);
  const manual = queue.create(f.postId).id;
  const running = queue.next();
  queue.claim(running);
  assert.equal(running.run_id, manual);
  f.db.exec(
    "CREATE TEMP TRIGGER reject_target BEFORE INSERT ON run_targets BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  f.advance(5200);
  loop.tick();
  assert.deepEqual(
    [schedules.detail(one).status, schedules.detail(two).status],
    ["scheduled", "scheduled"],
  );
  assert.equal(queue.history.list().length, 1);
  assert.equal(kicks, 0);
  f.db.exec("DROP TRIGGER reject_target");
  loop.tick();
  loop.tick();
  assert.equal(kicks, 2);
  assert.equal(queue.history.list().length, 3);
  assert.equal(queue.run(manual).status, "running");
  for (const id of [one, two]) {
    const row = schedules.detail(id);
    assert.equal(row.status, "dispatched");
    assert.equal(queue.run(row.run_id).status, "queued");
    assert.equal(
      queue.history.detail(row.run_id).events[0].event_code,
      "created",
    );
    assert.throws(() => schedules.cancel(id));
    assert.throws(() => queue.enqueueSchedule(id));
  }
});

test("Boot, suspend/resume and long gaps mark missed without catch-up; explicit preparation once", (t) => {
  const f = setup(t);
  let { loop, schedules } = f.connect();
  const missed = schedules.save(f.input),
    skip = schedules.save(f.input);
  f.advance(5100);
  ({ loop, schedules } = f.restart());
  loop.tick();
  assert.equal(f.db.prepare("SELECT count(*) n FROM runs").get().n, 0);
  assert.equal(schedules.detail(missed).status, "missed");
  const run = loop.prepareMissed(missed);
  assert.equal(schedules.detail(missed).run_id, run);
  assert.throws(() => loop.prepareMissed(missed));
  {
    schedules.cancel(skip);
    assert.throws(() => loop.prepareMissed(skip));
    const sleep = schedules.save({ ...f.input, time: "00:01" });
    const gap = schedules.save({ ...f.input, time: "00:02" });
    loop.suspend();
    f.advance(60000);
    loop.tick();
    assert.equal(schedules.detail(sleep).status, "scheduled");
    loop.resume();
    assert.equal(schedules.detail(sleep).status, "missed");
    f.advance(60000);
    loop.tick();
    assert.equal(schedules.detail(gap).status, "missed");
    assert.equal(f.db.prepare("SELECT count(*) n FROM runs").get().n, 1);
    assert.equal(schedules.detail(missed).status, "dispatched");
  }
});

test("Unavailable group or missing image produces attention instead of a partial run", async (t) => {
  const f = setup(t),
    { schedules, queue, loop } = f.connect();
  const groupSchedule = schedules.save({ ...f.input, groupIds: ["g2"] });
  const images = postImages(f.db, f.dir);
  const [image] = await images.add([path.resolve("icon.svg.png")], f.postId);
  const imageSchedule = schedules.save({ ...f.input, groupIds: ["g1"] });
  fs.unlinkSync(image.path);
  f.db.exec(
    "DROP TRIGGER archive_in_use; UPDATE facebook_groups SET archived_at=1 WHERE id='g2'",
  );
  loop.tick();
  f.advance(5000);
  loop.tick();
  assert.equal(queue.history.list().length, 0);
  for (const id of [groupSchedule, imageSchedule]) {
    assert.equal(schedules.detail(id).status, "missed");
    assert.ok(schedules.detail(id).issue);
    assert.throws(() => loop.prepareMissed(id));
  }
  assert.equal(f.notifications.filter((e) => e.type === "blocked").length, 2);
});

test("Due runs pause for login and verification; dashboard preserves event counts after confirmation", async (t) => {
  const f = setup(t);
  let browser = "login_required",
    prepared = 0;
  const emptyKick = f.connect();
  const worker = queueWorker(
    emptyKick.queue,
    {
      browserState: async () => browser,
      runPost: async ({ onProgress }) => {
        prepared++;
        onProgress({ state: "ready" });
      },
    },
    f.dir,
  );
  const { schedules, queue, loop } = f.connect(() => worker.kick());
  const a = schedules.save(f.input);
  loop.tick();
  f.advance(5000);
  loop.tick();
  await worker.kick();
  const run = schedules.detail(a).run_id;
  assert.equal(queue.run(run).status, "paused");
  browser = "verification";
  queue.resume(run);
  await worker.kick();
  assert.equal(queue.run(run).status, "paused");
  assert.equal(prepared, 0);
  browser = "authenticated";
  assert.equal(f.db.prepare("SELECT blocked_reason FROM browser_job_state").get().blocked_reason,"verification");
  f.db.prepare("UPDATE browser_job_state SET blocked_reason=NULL,blocked_at=NULL").run();
  queue.resume(run);
  await worker.kick();
  assert.equal(prepared, 2);
  queue.confirm(run, queue.history.detail(run).targets[0].id);
  const now = f.clock() + 10000;
  const d = dashboard(f.db, 7, now);
  assert.equal(d.totals.prepared, 2);
  assert.equal(d.totals.confirmed_posted, 1);
  assert.equal(d.counts.groups, 2);
  assert.equal(d.counts.running, 0);
  assert.equal(
    d.series.reduce((n, row) => n + row.prepared, 0),
    2,
  );
  assert.equal(d.recent[0].event_code, "confirmed_posted");
});

test("UTC conversion crosses midnight, rejects DST gaps and is independent of system timezone", () => {
  assert.equal(
    localInstant("2031-08-02", "00:00", "Asia/Ho_Chi_Minh"),
    base + 5000,
  );
  assert.deepEqual(localParts(base + 5000, "UTC"), {
    date: "2031-08-01",
    time: "17:00",
  });
  assert.throws(
    () => localInstant("2027-03-14", "02:30", "America/New_York"),
    /không tồn tại/,
  );
  assert.throws(
    () => localInstant("2027-11-07", "01:30", "America/New_York"),
    /không duy nhất/,
  );
  const saved = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      assert.equal(
        localInstant("2031-08-02", "00:00", "Asia/Ho_Chi_Minh"),
        base + 5000,
      );
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});
