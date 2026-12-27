const {
  localParts,
  shiftDay,
  localInstant,
} = require("../../renderer/utils/calendar-time");

function dashboard(db, days, now = Date.now()) {
  if (days !== 7 && days !== 30)
    throw new Error("Khoảng thời gian không hợp lệ.");
  const timezone = JSON.parse(
    db.prepare("SELECT value_json FROM app_settings WHERE key='timezone'").get()
      ?.value_json ?? '"Asia/Ho_Chi_Minh"',
  );
  const today = localParts(now, timezone).date;
  const first = shiftDay(today, 1 - days);
  function boundary(day) {
    // Some zones skip or repeat midnight. Find the first instant with the requested local date.
    try {
      return localInstant(day, "00:00", timezone);
    } catch {
      const base = Date.parse(day + "T00:00Z");
      let low = base - 172800000,
        high = base + 172800000;
      while (high - low > 1) {
        const mid = Math.floor((low + high) / 2);
        if (localParts(mid, timezone).date < day) low = mid;
        else high = mid;
      }
      return high;
    }
  }
  const candidates = db
    .prepare(
      `
    SELECT * FROM (
      SELECT id AS target_id,prepared_at AS occurred_at,'prepared' AS event_code FROM run_targets WHERE prepared_at IS NOT NULL
      UNION ALL SELECT id,confirmed_at,'confirmed_posted' FROM run_targets WHERE confirmed_at IS NOT NULL
      UNION ALL SELECT target_id,occurred_at,event_code FROM activity_logs
        WHERE target_id IS NOT NULL AND event_code IN ('failed','published','submit_clicked','pending_review','unknown')
    ) WHERE occurred_at>=? AND occurred_at<=? ORDER BY occurred_at`,
    )
    .all(boundary(first), now);
  const dates = Array.from({ length: days }, (_, i) => shiftDay(first, i));
  const series = dates.map((date) => ({
    date,
    prepared: 0,
    confirmed_posted: 0,
    published: 0,
    submit_clicked: 0,
    pending_review: 0,
    unknown: 0,
    failed: 0,
  }));
  const seen = new Set();
  for (const event of candidates) {
    const day = localParts(event.occurred_at, timezone).date;
    const row = series[dates.indexOf(day)];
    const key = JSON.stringify([day, event.event_code, event.target_id]);
    if (row && !seen.has(key)) {
      row[event.event_code]++;
      seen.add(key);
    }
  }
  const totals = Object.fromEntries(
    ["prepared", "confirmed_posted", "published", "submit_clicked", "pending_review", "unknown", "failed"].map((code) => [
      code,
      new Set(
        candidates.filter((e) => e.event_code === code).map((e) => e.target_id),
      ).size,
    ]),
  );
  const counts = db
    .prepare(
      `SELECT
    (SELECT count(*) FROM facebook_groups WHERE archived_at IS NULL) AS groups,
    (SELECT count(*) FROM posts WHERE status='draft') AS drafts,
    (SELECT count(*) FROM templates) AS templates,
    (SELECT count(*) FROM schedules WHERE status='scheduled' AND due_at>?) AS upcoming,
    (SELECT count(*) FROM schedules WHERE status='missed') AS missed,
    (SELECT count(*) FROM runs WHERE status='queued') AS queued,
    (SELECT count(DISTINCT run_id) FROM run_targets WHERE status IN ('running','sending')) AS running`,
    )
    .get(now);
  const upcoming = db
    .prepare(
      "SELECT id,title_snapshot,due_at,timezone FROM schedules WHERE status='scheduled' AND due_at>? ORDER BY due_at,id LIMIT 5",
    )
    .all(now);
  const recent = db
    .prepare(
      `SELECT e.id,e.run_id,e.event_code,e.actor,e.occurred_at,r.title_snapshot,t.name_snapshot
    FROM activity_logs e LEFT JOIN runs r ON r.id=e.run_id LEFT JOIN run_targets t ON t.id=e.target_id
    ORDER BY e.occurred_at DESC,e.id DESC LIMIT 6`,
    )
    .all();
  return { counts, totals, series, upcoming, recent };
}
module.exports = { dashboard };
