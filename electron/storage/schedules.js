const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { assetPath } = require("./media");
const { groupUrl } = require("../validation");
const { saveSchedule } = require("./snapshots");
const { localInstant } = require("../../renderer/utils/calendar-time");

function scheduleService(db, dir, clock = Date.now) {
  function get(id) {
    if (typeof id !== "string" || !id.trim())
      throw new Error("ID lịch không hợp lệ.");
    const row = db
      .prepare(
        "SELECT s.*,r.id AS run_id FROM schedules s LEFT JOIN runs r ON r.schedule_id=s.id WHERE s.id=?",
      )
      .get(id);
    if (!row) throw new Error("Không tìm thấy lịch.");
    return row;
  }
  const timezone = () =>
    JSON.parse(
      db
        .prepare("SELECT value_json FROM app_settings WHERE key='timezone'")
        .get()?.value_json ?? '"Asia/Ho_Chi_Minh"',
    );
  const groups = (id) =>
    db
      .prepare(
        `SELECT g.id,g.name,g.canonical_url,g.archived_at FROM schedule_groups sg
    JOIN facebook_groups g ON g.id=sg.group_id WHERE sg.schedule_id=? ORDER BY sg.position`,
      )
      .all(id);
  const media = (row) => JSON.parse(row.images_snapshot_json);
  function issues(row) {
    const destinations = groups(row.id);
    if (!destinations.length) return "Lịch không có nhóm.";
    for (const group of destinations) {
      try {
        if (
          group.archived_at !== null ||
          groupUrl(group.canonical_url) !== group.canonical_url
        )
          throw new Error();
      } catch {
        return "Một nhóm trong lịch không còn khả dụng. Hãy sửa lịch trước khi chạy.";
      }
    }
    try {
      for (const image of media(row)) {
        const file = assetPath(dir, image.asset_key, image.mime);
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size !== image.byte_size) throw new Error();
      }
    } catch {
      return "Ảnh của lịch bị thiếu hoặc không hợp lệ. Hãy cập nhật ảnh cho lịch.";
    }
    return null;
  }
  function save(input) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Error("Dữ liệu lịch không hợp lệ.");
    const {
      id,
      postId,
      date,
      time,
      groupIds,
      title,
      body,
      refreshImages = false,
      mode,
      expectedPage,
      postDelay,
    } = input;
    const prior = id === undefined ? null : get(id);
    const zone = prior?.timezone ?? timezone();
    if (
      (!prior && (typeof postId !== "string" || !postId.trim())) ||
      !Array.isArray(groupIds) ||
      groupIds.some((g) => typeof g !== "string" || !g.trim()) ||
      new Set(groupIds).size !== groupIds.length ||
      typeof refreshImages !== "boolean" ||
      [title, body].some((v) => v !== undefined && typeof v !== "string")
    )
      throw new Error("Dữ liệu lịch hoặc danh sách nhóm không hợp lệ.");
    return saveSchedule(
      db,
      {
        id,
        postId,
        groupIds,
        dueAt: localInstant(date, time, zone),
        timezone: zone,
        title: prior ? title : undefined,
        body: prior ? body : undefined,
        refreshImages,
        mode,
        expectedPage,
        postDelay,
      },
      clock(),
    );
  }
  return {
    list: () =>
      db
        .prepare(
          `SELECT s.id,s.post_id,s.title_snapshot,s.due_at,s.timezone,s.created_at,s.status,s.mode,r.id AS run_id,
      json_array_length(s.images_snapshot_json) AS image_count,
      (SELECT count(*) FROM schedule_groups WHERE schedule_id=s.id) AS group_count
      FROM schedules s LEFT JOIN runs r ON r.schedule_id=s.id ORDER BY s.due_at,s.id`,
        )
        .all(),
    detail: (id) => {
      const row = get(id);
      return {
        ...row,
        groups: groups(id),
        images: media(row).map((image) => ({
          name: image.original_name,
          preview: pathToFileURL(assetPath(dir, image.asset_key, image.mime))
            .href,
        })),
        issue: ["scheduled", "missed"].includes(row.status)
          ? issues(row)
          : null,
      };
    },
    save,
    cancel(id) {
      const row = get(id);
      if (row.status === "cancelled") return false;
      if (row.status === "dispatched")
        throw new Error("Lịch đã chuyển vào hàng đợi.");
      return Boolean(
        db
          .prepare(
            "UPDATE schedules SET status='cancelled',updated_at=max(created_at,?) WHERE id=? AND status IN ('scheduled','missed')",
          )
          .run(clock(), id).changes,
      );
    },
    due: (now) =>
      db
        .prepare(
          "SELECT id FROM schedules WHERE status='scheduled' AND due_at<=? ORDER BY due_at,id",
        )
        .all(now)
        .map((r) => r.id),
    markMissed: (now, id = null) =>
      Number(
        db
          .prepare(
            "UPDATE schedules SET status='missed',updated_at=max(created_at,?) WHERE status='scheduled' AND due_at<=? AND (? IS NULL OR id=?)",
          )
          .run(now, now, id, id).changes,
      ),
    validateDispatch(row) {
      const problem = issues(row);
      if (problem)
        throw Object.assign(new Error(problem), { code: "INVALID_SNAPSHOT" });
    },
  };
}
module.exports = { scheduleService };
