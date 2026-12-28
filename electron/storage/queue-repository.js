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

function queueRepository(db,clock=Date.now) {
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
    at = clock(),
  ) {
    db.prepare(
      "INSERT INTO activity_logs(run_id,target_id,event_code,actor,reason_code,occurred_at) VALUES(?,?,?,?,?,?)",
    ).run(runId, target, event, actor, reason, at);
  }

  function create(postId, acceptExcluded, mode, delay, expectedPage = null) {
    const postDelay = require("./browser-jobs").delaySeconds(delay ?? db.prepare("SELECT post_default FROM browser_job_state WHERE id=1").get().post_default);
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
      return { needsConfirmation: true, excluded, eligibleCount: eligible.length };
    const duplicate = db
      .prepare(
        `SELECT id,mode FROM runs WHERE source_post_id=? AND schedule_id IS NULL
      AND (status IN ('queued','running','paused') OR (mode=? AND created_at>=?))
      ORDER BY (status IN ('queued','running','paused')) DESC,created_at DESC LIMIT 1`,
      )
      .get(postId, mode, clock() - 2000);
    if (duplicate && duplicate.mode !== mode)
      return { id: duplicate.id, mode: duplicate.mode, modeConflict: true };
    if (duplicate) return { id: duplicate.id, mode, excluded, existing: true };
    const id = randomUUID(),
      now = clock();
    const images = db
      .prepare(
        "SELECT asset_key,mime,original_name,byte_size FROM post_images WHERE post_id=? ORDER BY position",
      )
      .all(postId);
    db.prepare(
      "INSERT INTO runs(id,source_post_id,title_snapshot,body_snapshot,images_snapshot_json,created_at,mode,post_delay,expected_page_id) VALUES(?,?,?,?,?,?,?,?,?)",
    ).run(id, postId, post.title, post.body, JSON.stringify(images), now, mode, postDelay, expectedPage);
    if (mode === "publish") db.prepare("UPDATE browser_job_state SET post_default=? WHERE id=1").run(postDelay);
    const add = db.prepare(
      "INSERT INTO run_targets(id,run_id,group_id,name_snapshot,url_snapshot,position) VALUES(?,?,?,?,?,?)",
    );
    eligible.forEach((g, i) =>
      add.run(randomUUID(), id, g.id, g.name, g.canonical_url, i),
    );
    log(id, "created", "user", null, null, now);
    return { id, mode, excluded, existing: false };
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
      JOIN browser_job_state b ON b.id=1
      WHERE r.status IN ('queued','running') AND t.status='queued' AND b.blocked_reason IS NULL
        AND (r.mode!='publish' OR b.post_after<=?)
      ORDER BY r.created_at,r.rowid,t.position LIMIT 1`,
      )
      .get(clock());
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
      now = Math.max(clock(), row.created_at);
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
  function beginSubmit(target) {
    const current = db.prepare("SELECT status,error_code FROM run_targets WHERE id=? AND run_id=?").get(target.id,target.run_id);
    if (current?.status !== "running") return "stop";
    if (current.error_code === "user_request") return "cancel";
    const row = run(target.run_id);
    if (row.status !== "running") return "hold";
    if (row.mode !== "publish" || !validTarget(target)) return "invalid";
    const now = clock();
    const guard = db.prepare("SELECT blocked_reason,post_after FROM browser_job_state WHERE id=1").get();
    if (guard.blocked_reason || guard.post_after>now) return "hold";
    db.prepare("UPDATE run_targets SET status='sending',submitted_at=max(started_at,?) WHERE id=?").run(now,target.id);
    log(target.run_id,"sending","system",target.id,null,now);
    return "send";
  }
  function finish(target, status, reason, postUrl = null) {
    if (status === "queued") {
      const held = db.prepare("UPDATE run_targets SET status='queued',error_code=NULL WHERE id=? AND status='running'").run(target.id);
      if (!held.changes) throw Error("Tác vụ không còn đang chuẩn bị.");
      return;
    }
    const sent = db.prepare("SELECT status FROM run_targets WHERE id=?").get(target.id)?.status==="sending";
    const result = db
      .prepare(
        `UPDATE run_targets SET status=?,error_code=?,finished_at=max(started_at,?),
      prepared_at=CASE WHEN ?='prepared' THEN max(started_at,?) ELSE NULL END,post_url=?
      WHERE id=? AND (
        (status='running' AND ? IN ('prepared','interrupted','failed','cancelled')) OR
        (status='sending' AND (? IN ('submit_clicked','published','pending_review','unknown') OR (?='failed' AND ?='submit_rejected')))
      )`,
      )
      .run(status, reason, clock(), status, clock(), postUrl, target.id, status, status, status, reason);
    if (!result.changes) throw new Error("Tác vụ không còn đang chạy.");
    if (sent) db.prepare("UPDATE browser_job_state SET post_after=max(post_after,?) WHERE id=1")
      .run(clock()+run(target.run_id).post_delay*1000);
    if (reason === "posting_restricted")
      db.prepare("UPDATE browser_job_state SET blocked_reason=?,blocked_at=?,blocked_source='post' WHERE id=1").run(reason,clock());
    log(
      target.run_id,
      status,
      "system",
      target.id,
      reason && !["invalid_group","session_unavailable","fill_failed","user_request",
        "submit_rejected","submit_unknown","upload_unverified","posting_restricted"].includes(reason)
        ? "fill_failed" : reason,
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
    beginSubmit,
    finish,
  };
}

module.exports = { queueRepository, runStatuses };
