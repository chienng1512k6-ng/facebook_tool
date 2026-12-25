const { transaction } = require("./connection");
const { snapshotRun } = require("./snapshots");
const { queueRepository } = require("./queue-repository");
const { historyService } = require("./history");

function queueService(db, dir, emit = () => {}) {
  const repo = queueRepository(db);
  function commit(action, id) {
    const result = transaction(db, action);
    emit({ runId: id ?? result?.id ?? null });
    return result;
  }

  function summarize(id) {
    const run = repo.run(id);
    const statuses = repo.targets(id).map((t) => t.status);
    if (statuses.includes("running")) return;
    if (statuses.includes("queued")) {
      if (!["paused", "interrupted"].includes(run.status))
        repo.setRun(id, "queued");
      return;
    }
    const success = statuses.filter(
      (s) => s === "prepared" || s === "confirmed_posted",
    ).length;
    const status = statuses.includes("interrupted")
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
      Math.max(Date.now(), run.started_at ?? run.created_at),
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
    create: (postId, acceptExcluded = false) => {
      if (
        typeof postId !== "string" ||
        !postId.trim() ||
        typeof acceptExcluded !== "boolean"
      )
        throw new Error("ID bài không hợp lệ.");
      return commit(() => repo.create(postId, acceptExcluded));
    },
    // Invoked by the future scheduler only. The schedule's existing UNIQUE key prevents duplicate dispatch.
    enqueueSchedule(id) {
      const runId = snapshotRun(db, id, (runId) => repo.log(runId, "created"));
      emit({ runId });
      return runId;
    },
    recover() {
      commit(() => {
        const rows = db
          .prepare(
            "SELECT id FROM runs WHERE status IN ('queued','running','paused')",
          )
          .all();
        for (const { id } of rows) {
          for (const target of repo
            .targets(id)
            .filter((t) => t.status === "running"))
            repo.finish(target, "interrupted", null);
          repo.setRun(id, "interrupted");
          repo.log(id, "interrupted");
          summarize(id);
        }
      });
    },
    next: repo.next,
    run: repo.run,
    validTarget: repo.validTarget,
    claim: (target) => commit(() => repo.claim(target), target.run_id),
    finish: (target, status, reason, sessionLost = false) =>
      commit(() => {
        repo.finish(target, status, reason);
        if (sessionLost) pause(target.run_id, "session_unavailable");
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
        repo.run(id);
        const targets = repo.targets(id);
        const waiting = targets.filter((target) => target.status === "queued");
        const update = db.prepare(
          "UPDATE run_targets SET status='cancelled',error_code=NULL,finished_at=max(coalesce(started_at,0),?) WHERE id=? AND status='queued'",
        );
        for (const target of waiting) {
          if (update.run(Date.now(), target.id).changes)
            repo.log(id, "cancelled", "user", target.id, "user_request");
        }
        if (waiting.length) summarize(id);
        return {
          inFlight: repo.targets(id).some((t) => t.status === "running"),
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
          "UPDATE run_targets SET status='queued',finished_at=NULL,error_code=NULL WHERE id=?",
        );
        for (const targetId of ids) {
          const target = targets.find((t) => t.id === targetId);
          if (
            !target ||
            !(
              target.status === "failed" ||
              (target.status === "interrupted" && checked)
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
          targets.some((t) => t.status === "running") ? "running" : "queued",
        );
      }, id),
    confirm: (id, targetId) =>
      commit(() => {
        const target = repo
          .targets(repo.run(id).id)
          .find((t) => t.id === targetId);
        if (target?.status === "confirmed_posted") return false;
        if (target?.status !== "prepared")
          throw new Error("Chỉ xác nhận tác vụ đã chuẩn bị.");
        // The existing record_confirmation trigger adds the user event in this transaction.
        db.prepare(
          "UPDATE run_targets SET status='confirmed_posted',confirmed_at=max(prepared_at,?) WHERE id=? AND status='prepared'",
        ).run(Date.now(), target.id);
        return true;
      }, id),
  };
}

module.exports = { queueService };
