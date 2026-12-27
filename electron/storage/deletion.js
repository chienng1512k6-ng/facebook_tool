const { transaction } = require("./connection");

const resources = {
  posts: {
    table: "posts",
    label: "title",
    checks: [
      [
        "SELECT 1 FROM schedules WHERE post_id=? AND status IN ('scheduled','missed') LIMIT 1",
        "Bài viết còn lịch đang chờ hoặc bị lỡ. Hủy hoặc xóa các lịch này trước khi xóa bài.",
      ],
      [
        `SELECT 1 FROM runs r LEFT JOIN schedules s ON s.id=r.schedule_id
        WHERE coalesce(r.source_post_id,s.post_id)=? AND (
          r.status IN ('queued','running','paused','interrupted') OR EXISTS (
            SELECT 1 FROM run_targets t WHERE t.run_id=r.id
            AND t.status IN ('queued','running','sending','interrupted','unknown')
          )
        ) LIMIT 1`,
        "Bài viết còn lượt chờ, đang xử lý, tạm dừng hoặc chưa rõ kết quả. Mở Hàng đợi để xử lý trước khi xóa bài.",
      ],
      [
        `SELECT 1 FROM schedules s WHERE s.post_id=? AND s.status='dispatched'
        AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.schedule_id=s.id) LIMIT 1`,
        "Lịch đã chuyển vào hàng đợi nhưng không tìm thấy lượt xử lý. Cần kiểm tra dữ liệu lịch trước khi xóa bài.",
      ],
    ],
  },
  groups: {
    table: "facebook_groups",
    label: "name",
    checks: [
      [
        "SELECT 1 FROM post_groups WHERE group_id=? LIMIT 1",
        "Nhóm còn được chọn trong bài viết. Bỏ liên kết trong bài trước.",
      ],
      [
        "SELECT 1 FROM schedule_groups WHERE group_id=? LIMIT 1",
        "Nhóm còn thuộc lịch. Sửa hoặc xóa lịch đủ điều kiện trước.",
      ],
      [
        "SELECT 1 FROM run_targets WHERE group_id=? AND status IN ('queued','running','sending','interrupted','unknown') LIMIT 1",
        "Nhóm còn tác vụ chờ, đang chạy hoặc gián đoạn. Giải quyết tác vụ trước.",
      ],
    ],
  },
  schedules: {
    table: "schedules",
    label: "title_snapshot",
    checks: [
      [
        "SELECT 1 FROM runs WHERE schedule_id=? LIMIT 1",
        "Lịch đã sinh lượt xử lý và được giữ để bảo toàn lịch sử.",
      ],
      [
        "SELECT 1 FROM schedules WHERE id=? AND status='dispatched'",
        "Lịch đã chuyển vào hàng đợi.",
      ],
    ],
  },
  categories: { table: "group_categories", label: "name", checks: [] },
  templates: { table: "templates", label: "name", checks: [] },
};

function deleteRecords(db, kind, ids) {
  if (
    !Object.hasOwn(resources, kind) ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 20000 ||
    ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 256)
  )
    throw new Error("Danh sách xóa không hợp lệ.");
  const resource = resources[kind];
  return transaction(db, () => {
    const extra = kind === "groups" ? ",canonical_url AS detail" : "";
    const lookup = db.prepare(
      "SELECT " +
        resource.label +
        " AS label" +
        extra +
        " FROM " +
        resource.table +
        " WHERE id=?",
    );
    const remove = db.prepare("DELETE FROM " + resource.table + " WHERE id=?");
    const dependencies = resource.checks.map(([sql, reason]) => [
      db.prepare(sql),
      reason,
    ]);
    return [...new Set(ids)].map((id) => {
      const record = lookup.get(id);
      if (!record)
        return {
          id,
          status: "missing",
          label: "Bản ghi không còn tồn tại",
          reasons: ["Dữ liệu đã bị xóa hoặc không còn tồn tại."],
        };
      const label = record.label || "Bản ghi chưa đặt tên";
      const reasons = dependencies
        .filter(([check]) => check.get(id))
        .map(([, reason]) => reason);
      if (reasons.length)
        return { id, label, detail: record.detail, status: "blocked", reasons };
      remove.run(id);
      return {
        id,
        label,
        detail: record.detail,
        status: "deleted",
        reasons: [],
      };
    });
  });
}
module.exports = { deleteRecords };
