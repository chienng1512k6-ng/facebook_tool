const { randomUUID } = require("node:crypto");
const { groupUrl } = require("../validation");

function delaySeconds(value = 180) {
  if (!Number.isInteger(value) || value < 1 || value > 86400)
    throw Error("Khoảng nghỉ phải từ 1 giây đến 24 giờ.");
  return value;
}

function browserJobs(db, clock = Date.now) {
  const atomic = action => require("./connection").transaction(db, action);
  const state = () => db.prepare("SELECT * FROM browser_job_state WHERE id=1").get();
  const settle = id => db.prepare(`UPDATE page_join_batches SET status='done' WHERE id=? AND status IN ('queued','paused')
    AND NOT EXISTS(SELECT 1 FROM page_join_targets WHERE batch_id=? AND status IN ('queued','checking','sending'))`).run(id,id);
  const finish = (job, status, reason) => atomic(() => {
    const prior = db.prepare("SELECT status FROM page_join_targets WHERE page_id=? AND url=? AND batch_id=?")
      .get(job.page_id,job.url,job.batch_id);
    if (!["checking","sending"].includes(prior?.status)) return;
    db.prepare("UPDATE page_join_targets SET status=?,reason=? WHERE page_id=? AND url=? AND batch_id=?")
      .run(status,reason,job.page_id,job.url,job.batch_id);
    if (reason === "verification" || reason === "posting_restricted") block(reason);
    settle(job.batch_id);
  });
  function block(reason, source = "join") {
    db.prepare("UPDATE browser_job_state SET blocked_reason=?,blocked_at=?,blocked_source=? WHERE id=1").run(reason,clock(),source);
  }
  return {
    state, block, finish,
    failClaim(job) {
      const row = db.prepare("SELECT status FROM page_join_targets WHERE page_id=? AND url=? AND batch_id=?")
        .get(job.page_id,job.url,job.batch_id);
      if (row?.status === "sending") finish(job,"unknown","click_uncertain");
      if (row?.status === "checking") finish(job,"failed","execution_error");
    },
    defaults: value => db.prepare("UPDATE browser_job_state SET post_default=? WHERE id=1").run(delaySeconds(value)),
    unblock: () => db.prepare("UPDATE browser_job_state SET blocked_reason=NULL,blocked_at=NULL,blocked_source=NULL WHERE id=1").run(),
    recover() {
      atomic(() => {
        db.exec(`UPDATE page_join_targets SET status='unknown',reason='interrupted_after_click' WHERE status='sending';
          UPDATE page_join_targets SET status=CASE
            WHEN EXISTS(SELECT 1 FROM page_join_batches b WHERE b.id=batch_id AND b.status='cancelled')
            THEN 'cancelled' ELSE 'queued' END WHERE status='checking';
          `);
        db.prepare(`UPDATE page_join_batches SET status='paused',pause_source='recovery',
          pause_reason='app_restarted',paused_at=? WHERE status='queued'`).run(clock());
        for (const {id} of db.prepare("SELECT id FROM page_join_batches WHERE status='paused'").all()) settle(id);
      });
    },
    create(page, ids) {
      if (typeof page !== "string" || !/^\d{1,24}$/.test(page) ||
          !Array.isArray(ids) || !ids.length || ids.length>20000 ||
          ids.some(id=>typeof id!=="string" || !id || id.length>128))
        throw Error("Page ID hoặc danh sách nhóm không hợp lệ.");
      return atomic(() => {
        const id = randomUUID();
        db.prepare("INSERT INTO page_join_batches(id,page_id,delay_seconds,status,created_at) VALUES(?,?,180,'queued',?)").run(id,page,clock());
        const group = db.prepare("SELECT canonical_url,name FROM facebook_groups WHERE id=? AND archived_at IS NULL");
        const insert = db.prepare(`INSERT INTO page_join_targets VALUES(?,?,?,?,?,'queued',NULL)
          ON CONFLICT(page_id,url) WHERE status<>'cancelled' DO NOTHING`);
        const existing = db.prepare(`SELECT b.id,b.status FROM page_join_targets t
          JOIN page_join_batches b ON b.id=t.batch_id WHERE t.url=? AND t.status<>'cancelled'
          AND t.page_id IN (?,'current-session')
          AND (t.page_id=? OR NOT (t.status='manual' AND coalesce(t.reason,'') IN
            ('identity_unverified','page_identity_missing','page_identity_mismatch')))
          ORDER BY (b.status IN ('queued','paused')) DESC,b.created_at DESC LIMIT 1`);
        let added=0, duplicates=0, unavailable=0, related=null;
        for (const key of new Set(ids)) {
          const row = group.get(key);
          if (!row) { unavailable++; continue; }
          const url=groupUrl(row.canonical_url);
          const match=existing.get(url,page,page);
          if (!match && insert.run(page,url,row.name,id,added).changes) { added++; continue; }
          duplicates++;
          if (match && (!related || (!["queued","paused"].includes(related.status) &&
              ["queued","paused"].includes(match.status)))) related=match;
        }
        if (!added) db.prepare("DELETE FROM page_join_batches WHERE id=?").run(id);
        return {id:added ? id : related?.id ?? null,added,duplicates,unavailable,
          skipped:duplicates+unavailable, existingStatus:added ? null : related?.status ?? null};
      });
    },
    list: () => db.prepare(`SELECT b.*, count(t.url) AS total,
      sum(CASE WHEN t.status IN ('queued','checking','sending') THEN 1 ELSE 0 END) AS remaining
      FROM page_join_batches b JOIN page_join_targets t ON t.batch_id=b.id GROUP BY b.id
      ORDER BY (b.status IN ('queued','paused')) DESC,b.created_at DESC LIMIT 50`).all(),
    targets(id, page = 0) {
      if (typeof id!=="string" || !Number.isInteger(page) || page<0 || page>400) throw Error("Trang không hợp lệ.");
      return db.prepare("SELECT * FROM page_join_targets WHERE batch_id=? ORDER BY position LIMIT 50 OFFSET ?").all(id,page*50);
    },
    control(id, action, reason = "user_request") {
      const transitions = { pause:["paused","queued"], resume:["queued","paused"], cancel:["cancelled",null] };
      if (typeof id!=="string" || !Object.hasOwn(transitions,action)) throw Error("Thao tác không hợp lệ.");
      const [to,from] = transitions[action];
      atomic(() => {
        if (action==="resume" && db.prepare("SELECT page_id FROM page_join_batches WHERE id=?").get(id)?.page_id==="current-session")
          throw Error("Lượt cũ chưa có Page đích. Hãy hủy mục chờ và tạo lượt đã xác minh Page.");
        const changed=db.prepare("UPDATE page_join_batches SET status=? WHERE id=? AND status IN ('queued','paused') AND (? IS NULL OR status=?)")
          .run(to,id,from,from).changes;
        if (changed && action==="pause") db.prepare("UPDATE page_join_batches SET paused_at=?,pause_reason=?,pause_source=? WHERE id=?")
          .run(clock(),reason,reason==="user_request"?"user":"worker",id);
        if (action==="cancel") db.prepare("UPDATE page_join_targets SET status='cancelled' WHERE batch_id=? AND status='queued'").run(id);
      });
    },
    next() {
      return db.prepare(`SELECT t.* FROM page_join_batches b JOIN page_join_targets t ON t.batch_id=b.id
        WHERE b.status='queued' AND t.status='queued' AND b.page_id<>'current-session' AND
        EXISTS(SELECT 1 FROM browser_job_state WHERE id=1 AND blocked_reason IS NULL)
        ORDER BY b.created_at,b.rowid,t.position LIMIT 1`).get();
    },
    claim(job) {
      return !!db.prepare(`UPDATE page_join_targets SET status='checking'
        WHERE page_id=? AND url=? AND batch_id=? AND status='queued'
        AND EXISTS(SELECT 1 FROM page_join_batches b WHERE b.id=page_join_targets.batch_id
          AND b.page_id=page_join_targets.page_id AND b.page_id<>'current-session' AND b.status='queued')
        AND EXISTS(SELECT 1 FROM browser_job_state WHERE id=1 AND blocked_reason IS NULL)`)
        .run(job.page_id,job.url,job.batch_id).changes;
    },
    beforeClick(job) {
      return !!db.prepare(`UPDATE page_join_targets SET status='sending' WHERE page_id=? AND url=? AND batch_id=? AND status='checking'
        AND EXISTS(SELECT 1 FROM page_join_batches WHERE id=? AND status='queued')
        AND EXISTS(SELECT 1 FROM browser_job_state WHERE id=1 AND blocked_reason IS NULL)`).run(job.page_id,job.url,job.batch_id,job.batch_id).changes;
    },
    unclaimedStatus(job) {
      return db.prepare("SELECT status FROM page_join_batches WHERE id=?").get(job.batch_id).status==="cancelled" ? "cancelled" : "queued";
    },
  };
}
module.exports = { browserJobs, delaySeconds };
