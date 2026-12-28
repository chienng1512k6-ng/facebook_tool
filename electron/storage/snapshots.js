// Storage operations only. Nothing here schedules work or launches a browser.
const { randomUUID } = require("node:crypto");
const { transaction } = require("./connection");

function saveSchedule(
  db,
  {
    id,
    postId,
    groupIds,
    dueAt,
    timezone = "Asia/Ho_Chi_Minh",
    title,
    body,
    refreshImages = false,
    mode,
    postDelay,
    expectedPage,
  },
  now = Date.now(),
) {
  if (
    !Number.isSafeInteger(dueAt) ||
    dueAt <= now ||
    !Array.isArray(groupIds) ||
    !groupIds.length ||
    (mode !== undefined && !["prepare","publish"].includes(mode))
  )
    throw new Error("Lịch hoặc danh sách nhóm không hợp lệ.");
  new Intl.DateTimeFormat("vi", { timeZone: timezone });
  return transaction(db, () => {
    const previous = id
      ? db
          .prepare(
            "SELECT * FROM schedules WHERE id=? AND status IN ('scheduled','missed')",
          )
          .get(id)
      : null;
    if (id && !previous)
      throw new Error("Không thể sửa lịch đã chuyển hoặc đã hủy.");
    if (previous) postId = previous.post_id;
    const post = db
      .prepare("SELECT title,body,status FROM posts WHERE id=?")
      .get(postId);
    if (!post || (!previous && post.status !== "draft"))
      throw new Error("Không tìm thấy bài viết.");
    const content = body ?? previous?.body_snapshot ?? post.body;
    const heading = title ?? previous?.title_snapshot ?? post.title;
    if (
      typeof content !== "string" ||
      !content.trim() ||
      typeof heading !== "string"
    )
      throw new Error("Lịch cần có nội dung hợp lệ.");
    const media =
      previous && !refreshImages
        ? JSON.parse(previous.images_snapshot_json)
        : db
            .prepare(
              "SELECT asset_key,original_name,mime,byte_size FROM post_images WHERE post_id=? ORDER BY position",
            )
            .all(postId);
    const values = [
      postId,
      dueAt,
      timezone,
      heading,
      content,
      JSON.stringify(media),
      now,
      mode ?? previous?.mode ?? "prepare",
      require("./browser-jobs").delaySeconds(postDelay ?? previous?.post_delay),
      (mode ?? previous?.mode) === "publish" ? expectedPage ?? previous?.expected_page_id ?? null : null,
    ];
    if (id) {
      const update = db
        .prepare(
          "UPDATE schedules SET post_id=?,due_at=?,timezone=?,title_snapshot=?,body_snapshot=?,images_snapshot_json=?,updated_at=?,mode=?,post_delay=?,expected_page_id=?,status='scheduled' WHERE id=? AND status IN ('scheduled','missed')",
        )
        .run(...values, id);
      if (!update.changes) throw new Error("Không thể sửa lịch.");
      db.prepare("DELETE FROM schedule_groups WHERE schedule_id=?").run(id);
    } else {
      id = randomUUID();
      db.prepare(
        "INSERT INTO schedules(post_id,due_at,timezone,title_snapshot,body_snapshot,images_snapshot_json,updated_at,mode,post_delay,expected_page_id,id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(...values, id, values[6]);
    }
    const add = db.prepare(
      "INSERT INTO schedule_groups(schedule_id,group_id,position) SELECT ?,id,? FROM facebook_groups WHERE archived_at IS NULL AND id=?",
    );
    groupIds.forEach((group, i) => {
      if (!add.run(id, i, group).changes)
        throw new Error("Nhóm không còn khả dụng.");
    });
    return id;
  });
}

function snapshotRun(db, scheduleId, onCreated = () => {}, options = {}) {
  return transaction(db, () => {
    const id = randomUUID();
    const {
      expected = "scheduled",
      now = Date.now(),
      requireDue = false,
      validate,
    } = options;
    const row = db
      .prepare("SELECT * FROM schedules WHERE id=? AND status=?")
      .get(scheduleId, expected);
    if (!row || (requireDue && row.due_at > now))
      throw new Error("Lịch không còn chờ xử lý hoặc chưa đến hạn.");
    validate?.(row);
    db.prepare(
      "INSERT INTO runs(id,schedule_id,source_post_id,title_snapshot,body_snapshot,images_snapshot_json,created_at,mode,post_delay,expected_page_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      row.id,
      row.post_id,
      row.title_snapshot,
      row.body_snapshot,
      row.images_snapshot_json,
      now,
      row.mode,
      row.post_delay,
      row.expected_page_id,
    );
    const groups = db
      .prepare(
        "SELECT g.id,g.name,g.canonical_url,s.position FROM schedule_groups s JOIN facebook_groups g ON g.id=s.group_id WHERE s.schedule_id=? ORDER BY s.position",
      )
      .all(scheduleId);
    if (!groups.length) throw new Error("Lịch không có nhóm.");
    const add = db.prepare(
      "INSERT INTO run_targets(id,run_id,group_id,name_snapshot,url_snapshot,position) VALUES(?,?,?,?,?,?)",
    );
    for (const g of groups)
      add.run(randomUUID(), id, g.id, g.name, g.canonical_url, g.position);
    db.prepare(
      "UPDATE schedules SET status='dispatched',updated_at=? WHERE id=?",
    ).run(now, scheduleId);
    onCreated(id);
    return id;
  });
}
module.exports = { saveSchedule, snapshotRun };
