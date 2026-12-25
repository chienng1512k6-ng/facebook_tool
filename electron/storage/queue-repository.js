const { randomUUID } = require("node:crypto");
const { groupUrl } = require("../validation");

const runStatuses = [
  "queued",
  "running",
  "paused",
  "completed",
  "partial_failed",
  "failed",
  "cancelled",
  "interrupted",
];

function queueRepository(db) {
  function run(id) {
    if (typeof id !== "string" || !id.trim())
      throw new Error("ID lượt không hợp lệ.");
    const row = db.prepare("SELECT * FROM runs WHERE id=?").get(id);
    if (!row) throw new Error("Không tìm thấy lượt xử lý.");
    return row;
  }
  const targets = (id) =>
    db
      .prepare("SELECT * FROM run_targets WHERE run_id=? ORDER BY position")
      .all(id);
  const events = (id) =>
    db
      .prepare("SELECT * FROM activity_logs WHERE run_id=? ORDER BY id")
      .all(id);
  function log(
    runId,
    event,
    actor = "system",
    target = null,
    reason = null,
    at = Date.now(),
  ) {
    db.prepare(
      "INSERT INTO activity_logs(run_id,target_id,event_code,actor,reason_code,occurred_at) VALUES(?,?,?,?,?,?)",
    ).run(runId, target, event, actor, reason, at);
  }

  function create(postId, acceptExcluded) {
    const post = db.prepare("SELECT * FROM posts WHERE id=?").get(postId);
    if (!post || post.status !== "draft" || !post.body.trim())
      throw new Error("Bài nháp cần có nội dung trước khi chuẩn bị.");
    const groups = db
      .prepare(
        `SELECT g.id,g.name,g.canonical_url,g.archived_at FROM post_groups pg
      JOIN facebook_groups g ON g.id=pg.group_id WHERE pg.post_id=? ORDER BY pg.position`,
      )
      .all(postId);
    const eligible = groups.filter(eligibleGroup);
    const excluded = groups
      .filter((g) => !eligible.includes(g))
      .map((g) => g.name);
    if (!eligible.length)
      throw new Error(
        "Bài không có nhóm hợp lệ. Kiểm tra các nhóm đã lưu trữ hoặc URL.",
      );
    if (excluded.length && !acceptExcluded)
      return { needsConfirmation: true, excluded };
    const duplicate = db
      .prepare(
        `SELECT id FROM runs WHERE source_post_id=? AND schedule_id IS NULL
      AND (status IN ('queued','running','paused') OR created_at>=?) ORDER BY created_at DESC LIMIT 1`,
      )
      .get(postId, Date.now() - 2000);
    if (duplicate) return { id: duplicate.id, excluded, existing: true };
    const id = randomUUID(),
      now = Date.now();
    const images = db
      .prepare(
        "SELECT asset_key,mime,original_name,byte_size FROM post_images WHERE post_id=? ORDER BY position",
      )
      .all(postId);
    db.prepare(
      "INSERT INTO runs(id,source_post_id,title_snapshot,body_snapshot,images_snapshot_json,created_at) VALUES(?,?,?,?,?,?)",
    ).run(id, postId, post.title, post.body, JSON.stringify(images), now);
    const add = db.prepare(
      "INSERT INTO run_targets(id,run_id,group_id,name_snapshot,url_snapshot,position) VALUES(?,?,?,?,?,?)",
    );
    eligible.forEach((g, i) =>
      add.run(randomUUID(), id, g.id, g.name, g.canonical_url, i),
    );
    log(id, "created", "user", null, null, now);
    return { id, excluded, existing: false };
  }

  function eligibleGroup(group) {
    if (!group || group.archived_at !== null) return false;
    try {
      return groupUrl(group.canonical_url) === group.canonical_url;
    } catch {
      return false;
    }
  }
  function validTarget(target) {
    const g = db
      .prepare(
        "SELECT canonical_url,archived_at FROM facebook_groups WHERE id=?",
      )
      .get(target.group_id);
    return eligibleGroup(g) && g.canonical_url === target.url_snapshot;
  }
  function next() {
    return db
      .prepare(
        `SELECT t.* FROM run_targets t JOIN runs r ON r.id=t.run_id
      WHERE r.status IN ('queued','running') AND t.status='queued'
      ORDER BY r.created_at,r.rowid,t.position LIMIT 1`,
      )
      .get();
  }
  function setRun(id, status, finished = null) {
    db.prepare("UPDATE runs SET status=?,finished_at=? WHERE id=?").run(
      status,
      finished,
      id,
    );
  }
  function claim(target) {
    const row = run(target.run_id),
      now = Math.max(Date.now(), row.created_at);
    if (!["queued", "running"].includes(row.status)) return false;
    const result = db
      .prepare(
        "UPDATE run_targets SET status='running',attempt_count=attempt_count+1,started_at=?,finished_at=NULL,error_code=NULL WHERE id=? AND status='queued'",
      )
      .run(now, target.id);
    if (!result.changes) return false;
    db.prepare(
      "UPDATE runs SET status='running',started_at=coalesce(started_at,?) WHERE id=?",
    ).run(now, row.id);
    log(row.id, "started", "system", target.id, null, now);
    return true;
  }
  function finish(target, status, reason) {
    const result = db
      .prepare(
        `UPDATE run_targets SET status=?,error_code=?,finished_at=max(started_at,?),
      prepared_at=CASE WHEN ?='prepared' THEN max(started_at,?) ELSE NULL END WHERE id=? AND status='running'`,
      )
      .run(status, reason, Date.now(), status, Date.now(), target.id);
    if (!result.changes) throw new Error("Tác vụ không còn đang chạy.");
    log(
      target.run_id,
      status,
      "system",
      target.id,
      reason === "image_unavailable" ? "fill_failed" : reason,
    );
  }
  return {
    db,
    run,
    targets,
    events,
    log,
    create,
    validTarget,
    next,
    setRun,
    claim,
    finish,
  };
}

module.exports = { queueRepository, runStatuses };
