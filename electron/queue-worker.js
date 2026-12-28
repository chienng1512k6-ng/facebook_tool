const { assetPath } = require("./storage/media");
const { validateImage } = require("./validation");
const { reasons } = require("./execution-step");

function queueWorker(queue, poster, dir, onError = () => {}) {
  let loop = null,
    stopped = false,
    requested = false,
    leaseBlocked = null;
  async function process() {
    while (!stopped) {
      const task = queue.next();
      if (!task) return;
      const session = await poster.browserState();
      if (stopped) return;
      if (session === "verification") {
        queue.pause(task.run_id, "session_unavailable");
        queue.block?.("verification");
        return;
      }
      if (session !== "authenticated") {
        queue.trace?.(task, "session", "failed", "session_unavailable");
        if (!stopped) queue.pause(task.run_id, "session_unavailable");
        continue;
      }
      if (stopped || !queue.claim(task)) continue;
      const run = queue.run(task.run_id);
      let openedTab, keepTab = false;
      try {
        const trace = (name, result, reason, structure) =>
          queue.trace?.(task, name, result, reason, structure);
        trace("worker_mode", "ok", null, { mode: run.mode });
        let status = "failed",
          reason = "invalid_group",
          lost = false,
          submitted = false;
        if (queue.validTarget(task)) {
          reason = "image_unavailable";
          try {
            const images = JSON.parse(run.images_snapshot_json).map((a) =>
              assetPath(dir, a.asset_key, a.mime),
            );
            for (const file of images) await validateImage(file);
            if (stopped) return;
            reason = "invalid_group";
            if (!queue.validTarget(task)) throw new Error();
            reason = "fill_failed";
            let result;
            await poster.runPost({
              registerTab: page => { openedTab = page; },
              mode: run.mode,
              trace,
              caption: run.body_snapshot,
              groups: [task.url_snapshot],
              images,
              beforeSubmit: run.mode === "publish" ? () => {
                if (stopped) return "hold";
                const decision = queue.beginSubmit(task);
                submitted = decision === "send";
                return decision;
              } : undefined,
              onProgress: (event) => {
                result = event;
              },
            });
            if (submitted) {
              status = result?.state === "submit_clicked" ? "submit_clicked" : "unknown";
              reason = result?.reason ?? (status === "unknown" ? "submit_unknown" : null);
              lost = result?.halt === true || status === "unknown";
            } else if (result?.state === "hold") {
              status = "queued";
              reason = null;
            } else if (result?.state === "cancel") {
              status = "cancelled";
              reason = "user_request";
            } else if (result?.state === "invalid") {
              reason = "invalid_group";
            } else if (result?.state === "ready" && run.mode !== "publish") {
              status = "prepared";
              reason = null;
            } else reason = result?.reason || (result?.state === "ready" ? "mode_mismatch" : reason);
          } catch (error) {
            /* Persist fixed reason codes only. */
            if (submitted) {
              status = "unknown";
              reason = "submit_unknown";
              lost = true;
            } else if (reasons.has(error.message)) reason = error.message;
          }
          if (reason === "posting_restricted") lost = true;
          if (!stopped && (submitted || reason === "session_unavailable") &&
              (await poster.browserState()) === "verification") {
            queue.block?.("verification");
            status = submitted ? "unknown" : "interrupted";
            reason = submitted ? "submit_unknown" : "session_unavailable";
            lost = true;
          }
          if (
            status !== "prepared" &&
            ["fill_failed", "session_unavailable"].includes(reason) &&
            (reason === "session_unavailable" ||
              (await poster.browserState()) !== "authenticated")
          ) {
            lost = true;
            status = "interrupted";
            reason = "session_unavailable";
          }
        }
        trace("worker_result", status === "failed" || status === "unknown" ? "failed" : "ok",
          reason, { mode: run.mode, status, submitStarted: submitted });
        if (!stopped || submitted) queue.finish(task, status, reason, lost);
        keepTab = status === "prepared";
        if (reason === "posting_restricted") return;
      } finally {
        // Prepared drafts are left for the user's existing manual confirmation.
        if (!keepTab) await openedTab?.close().catch(() => {});
      }
    }
  }
  function kick() {
    if (stopped) return;
    requested = true;
    if (loop) return loop;
    loop = Promise.resolve()
      .then(async () => {
        while (requested && !stopped) {
          requested = false;
          if (!queue.next()) return;
          const release=poster.lease?.acquire('queue');
          if(poster.lease&&!release) {
            const target = queue.next();
            if (target && leaseBlocked !== target.id)
              queue.trace?.(target, "browser_lease", "waiting", null, { owner: poster.lease.owner });
            leaseBlocked = target?.id ?? null;
            return;
          }
          leaseBlocked = null;
          try{await process();}finally{release?.();}
        }
      })
      .catch(() => {
        requested = false;
        onError();
      })
      .finally(() => {
        loop = null;
        if (requested && !stopped) kick();
      });
    return loop;
  }
  return {
    kick,
    stop() {
      stopped = true;
    },
  };
}
module.exports = { queueWorker };
