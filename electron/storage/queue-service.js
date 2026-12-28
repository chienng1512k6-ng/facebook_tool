const { transaction } = require("./connection");
const { snapshotRun } = require("./snapshots");
const { queueRepository } = require("./queue-repository");
const { historyService } = require("./history");

function queueService(db, dir, emit = () => {}, clock=Date.now) {
  const repo = queueRepository(db,clock);
  function commit(action, id) {
    const result = transaction(db, action);
    emit({ runId: id ?? result?.id ?? null });
    return result;
  }

  function summarize(id) {
    const run = repo.run(id);
    const statuses = repo.targets(id).map((t) => t.status);
    if (statuses.some((s) => s === "running" || s === "sending")) return;
    if (statuses.includes("queued")) {
      if (!["paused", "interrupted"].includes(run.status))
        repo.setRun(id, "queued");
      return;
    }
    const success = statuses.filter(
      (s) => ["prepared","submit_clicked","confirmed_posted","published","pending_review"].includes(s),
    ).length;
    const status = statuses.some((s) => s === "interrupted" || s === "unknown")
      ? "interrupted"
      : success === statuses.length
        ? "completed"
        : success
          ? "partial_failed"
          : statuses.includes("failed")
            ? "failed"
            : "cancelled";
    repo.setRun(
      id,
      status,
      Math.max(clock(), run.started_at ?? run.created_at),
    );
    if (run.status !== status)
      repo.log(
        id,
        status === "interrupted"
          ? "interrupted"
          : status === "cancelled"
            ? "cancelled"
            : "completed",
      );
  }

  function pause(id, reason = null) {
    const row = repo.run(id);
    if (!["queued", "running"].includes(row.status)) return;
    repo.setRun(id, "paused");
    repo.log(id, "paused", reason ? "system" : "user", null, reason);
  }

  return {
    history: historyService(repo, dir),
    create: (postId, acceptExcluded = false, mode = "prepare", delay, expectedPage) => {
      if (
        typeof postId !== "string" ||
        !postId.trim() ||
        typeof acceptExcluded !== "boolean" ||
        !["prepare","publish"].includes(mode)
      )
        throw new Error("ID bài không hợp lệ.");
      return commit(() => repo.create(postId, acceptExcluded, mode, delay, expectedPage));
    },
    enqueueSchedule(id,options) {
      const runId = snapshotRun(db, id, (runId) => repo.log(runId, "created"),options);
      emit({ runId });
      return runId;
    },
    recover() {
      commit(() => {
        const rows = db
          .prepare(
            "SELECT id FROM runs WHERE status IN ('queued','running','paused') OR EXISTS(SELECT 1 FROM run_targets WHERE run_id=runs.id AND status='sending')",
          )
          .all();
        for (const { id } of rows) {
          for (const target of repo
            .targets(id)
            .filter((t) => ["running","sending"].includes(t.status)))
            repo.finish(target, target.status === "sending" ? "unknown" : "interrupted",
              target.status === "sending" ? "submit_unknown" : null);
          repo.setRun(id, "interrupted");
          repo.log(id, "interrupted");
          summarize(id);
        }
      });
    },
    next: repo.next,
    block: reason => commit(() => require("./browser-jobs").browserJobs(db,clock).block(reason,"post")),
    run: repo.run,
    validTarget: repo.validTarget,
    claim: (target) => commit(() => repo.claim(target), target.run_id),
    beginSubmit: (target) => commit(() => repo.beginSubmit(target), target.run_id),
    trace(target, name, result, reason = null, structure = null) {
      db.prepare(`INSERT INTO execution_steps(run_id,target_id,attempt,step,result,reason,structure,occurred_at)
        SELECT run_id,id,attempt_count,?,?,?,?,? FROM run_targets WHERE run_id=? AND id=?`)
        .run(name,result,reason,structure && JSON.stringify(structure),clock(),target.run_id,target.id);
      emit({ runId: target.run_id });
    },
    finish: (target, status, reason, sessionLost = false, postUrl = null) =>
      commit(() => {
        repo.finish(target, status, reason, postUrl);
        if (sessionLost) pause(target.run_id,
          ["posting_restricted","submit_unknown"].includes(reason) ? reason : "session_unavailable");
        summarize(target.run_id);
      }, target.run_id),
    pause: (id, reason) => commit(() => pause(id, reason), id),
    resume: (id) =>
      commit(() => {
        const state = repo.run(id).status;
        if (
          !["paused", "interrupted"].includes(state) ||
          !repo.targets(id).some((t) => t.status === "queued")
        )
          throw new Error("Không có tác vụ chờ để tiếp tục.");
        repo.setRun(id, "queued");
        repo.log(id, "started", "user");
      }, id),
    cancel: (id) =>
      commit(() => {
        const run = repo.run(id);
        const targets = repo.targets(id);
        const waiting = targets.filter((target) => target.status === "queued");
        const update = db.prepare(
          "UPDATE run_targets SET status='cancelled',error_code=NULL,finished_at=max(coalesce(started_at,0),?) WHERE id=? AND status='queued'",
        );
        for (const target of waiting) {
          if (update.run(clock(), target.id).changes)
            repo.log(id, "cancelled", "user", target.id, "user_request");
        }
        if (run.mode === "publish") {
          db.prepare("UPDATE run_targets SET error_code='user_request' WHERE run_id=? AND status='running'").run(id);
        }
        if (waiting.length) summarize(id);
        return {
          inFlight: repo.targets(id).some((t) => ["running","sending"].includes(t.status)),
        };
      }, id),
    retry: (id, ids, checked = false) =>
      commit(() => {
        repo.run(id);
        if (
          !Array.isArray(ids) ||
          !ids.length ||
          new Set(ids).size !== ids.length ||
          typeof checked !== "boolean"
        )
          throw new Error("Danh sách thử lại không hợp lệ.");
        const targets = repo.targets(id);
        const update = db.prepare(
          "UPDATE run_targets SET status='queued',finished_at=NULL,error_code=NULL,submitted_at=NULL WHERE id=?",
        );
        for (const targetId of ids) {
          const target = targets.find((t) => t.id === targetId);
          if (
            !target ||
            !(
              target.status === "failed" ||
              (["interrupted","unknown"].includes(target.status) && checked)
            )
          )
            throw new Error(
              "Chỉ thử lại tác vụ lỗi hoặc tác vụ gián đoạn đã được kiểm tra.",
            );
          update.run(targetId);
          repo.log(id, "created", "user", targetId, "user_request");
        }
        // Explicit retry resumes processing; targets not selected keep their result.
        repo.setRun(
          id,
          targets.some((t) => ["running","sending"].includes(t.status)) ? "running" : "queued",
        );
      }, id),
    confirm: (id, targetId) =>
      commit(() => {
        const target = repo
          .targets(repo.run(id).id)
          .find((t) => t.id === targetId);
        if (target?.status === "confirmed_posted") return false;
        if (!["prepared","unknown"].includes(target?.status))
          throw new Error("Chỉ xác nhận tác vụ đã chuẩn bị hoặc chưa rõ kết quả.");
        // The existing record_confirmation trigger adds the user event in this transaction.
        db.prepare(
          "UPDATE run_targets SET status='confirmed_posted',error_code=NULL,confirmed_at=max(coalesce(submitted_at,prepared_at),?) WHERE id=? AND status IN ('prepared','unknown')",
        ).run(clock(), target.id);
        if (target.status === "unknown") summarize(id);
        return true;
      }, id),
  };
}

module.exports = { queueService };
