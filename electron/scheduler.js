function scheduler({
  schedules,
  queue,
  kick,
  emit = () => {},
  clock = Date.now,
  interval = 5000,
  canDispatch = () => true,
}) {
  let last = null,
    timer = null,
    suspended = false,
    checking = false,
    reportedError = false;
  function deliver(id, missed = false, now = clock()) {
    if (!canDispatch()) return null;
    const runId = queue.enqueueSchedule(id, {
      expected: missed ? "missed" : "scheduled",
      now,
      requireDue: true,
      validate: schedules.validateDispatch,
    });
    if (runId) {
      emit({ type: "dispatched", scheduleId: id, runId });
      kick();
    }
    return runId;
  }
  function tick(resumed = false) {
    if (checking || suspended || !canDispatch()) return;
    checking = true;
    try {
      const now = clock();
      const gap = last === null || resumed || now - last > interval * 4;
      last = now;
      if (gap) {
        const count = schedules.markMissed(now);
        if (count) emit({ type: "missed", count });
        return;
      }
      for (const id of schedules.due(now)) {
        try {
          deliver(id, false, now);
        } catch (error) {
          if (error.code !== "INVALID_SNAPSHOT") throw error;
          schedules.markMissed(now, id);
          emit({ type: "blocked", scheduleId: id, message: error.message });
        }
      }
      reportedError = false;
    } catch {
      if (!reportedError) emit({ type: "error" });
      reportedError = true;
    } finally {
      checking = false;
    }
  }
  return {
    tick,
    start() {
      if (timer !== null) return;
      tick(true);
      timer = setInterval(tick, interval);
    },
    stop() {
      clearInterval(timer);
      timer = null;
      last = null;
    },
    suspend() {
      suspended = true;
    },
    resume() {
      suspended = false;
      tick(true);
    },
    prepareMissed: (id) => deliver(id, true),
  };
}
module.exports = { scheduler };
