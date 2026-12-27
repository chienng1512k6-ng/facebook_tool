const { randomUUID } = require("node:crypto");
const { transaction } = require("./connection");

function postsRepository(db) {
  function get(id) {
    if (typeof id !== "string" || !id.trim())
      throw new Error("ID bài viết không hợp lệ.");
    const post = db.prepare("SELECT * FROM posts WHERE id=?").get(id);
    if (!post) throw new Error("Không tìm thấy bài viết.");
    const groups = db
      .prepare(
        `SELECT g.id,g.name AS label,g.canonical_url AS url,g.archived_at
      FROM post_groups pg JOIN facebook_groups g ON g.id=pg.group_id WHERE pg.post_id=? ORDER BY pg.position`,
      )
      .all(id);
    return { ...post, groups };
  }

  function activate(id) {
    const post = get(id);
    if (post.status !== "draft")
      throw new Error("Hãy khôi phục bài trước khi chỉnh sửa.");
    db.exec("UPDATE posts SET is_current=0 WHERE is_current=1");
    db.prepare("UPDATE posts SET is_current=1 WHERE id=?").run(id);
    return id;
  }

  function create({ sourceId, templateId } = {}) {
    return transaction(db, () => {
      const source = sourceId === undefined ? null : get(sourceId);
      const template =
        templateId === undefined
          ? null
          : db
              .prepare("SELECT id,name,body FROM templates WHERE id=?")
              .get(templateId);
      if (templateId !== undefined && !template)
        throw new Error("Không tìm thấy mẫu.");
      const id = randomUUID();
      const now = Date.now();
      db.prepare(
        "INSERT INTO posts(id,template_id,title,body,created_at,updated_at) VALUES(?,?,?,?,?,?)",
      ).run(
        id,
        template?.id ?? source?.template_id ?? null,
        source?.title ?? template?.name ?? "",
        source?.body ?? template?.body ?? "",
        now,
        now,
      );
      if (source) {
        const insert = db.prepare(
          "INSERT INTO post_images(id,post_id,position,asset_key,original_name,mime,byte_size,created_at) VALUES(?,?,?,?,?,?,?,?)",
        );
        for (const image of db
          .prepare(
            "SELECT * FROM post_images WHERE post_id=? ORDER BY position",
          )
          .all(source.id))
          insert.run(
            randomUUID(),
            id,
            image.position,
            image.asset_key,
            image.original_name,
            image.mime,
            image.byte_size,
            now,
          );
        db.prepare(
          "INSERT INTO post_groups SELECT ?,group_id,position FROM post_groups WHERE post_id=?",
        ).run(id, source.id);
      } else {
        db.prepare(
          `INSERT INTO post_groups SELECT ?,id,row_number() OVER(ORDER BY position,id)-1 FROM facebook_groups
          WHERE selected=1 AND archived_at IS NULL`,
        ).run(id);
      }
      return activate(id);
    });
  }

  function save(id, patch) {
    return transaction(db, () => {
      const post = get(id);
      if (post.status !== "draft")
        throw new Error("Không thể sửa bài đã lưu trữ.");
      if (
        !patch ||
        typeof patch !== "object" ||
        Array.isArray(patch) ||
        Object.keys(patch).some(
          (key) => !["title", "body", "groupIds"].includes(key),
        )
      )
        throw new Error("Dữ liệu bài viết không hợp lệ.");
      const { title = post.title, body = post.body, groupIds } = patch;
      if (typeof title !== "string" || typeof body !== "string")
        throw new Error("Nội dung bài viết không hợp lệ.");
      if (groupIds !== undefined) {
        if (
          !Array.isArray(groupIds) ||
          groupIds.length > 20000 ||
          groupIds.some((g) => typeof g !== "string" || !g.trim()) ||
          new Set(groupIds).size !== groupIds.length
        )
          throw new Error("Danh sách nhóm không hợp lệ.");
        const existing = new Set(post.groups.map((g) => g.id));
        const available = db.prepare(
          "SELECT archived_at FROM facebook_groups WHERE id=?",
        );
        for (const group of groupIds) {
          const row = available.get(group);
          if (!row || (row.archived_at !== null && !existing.has(group)))
            throw new Error("Nhóm không còn khả dụng.");
        }
        db.prepare("DELETE FROM post_groups WHERE post_id=?").run(id);
        const link = db.prepare("INSERT INTO post_groups VALUES(?,?,?)");
        groupIds.forEach((group, i) => link.run(id, group, i));
      }
      db.prepare("UPDATE posts SET title=?,body=?,updated_at=? WHERE id=?").run(
        title,
        body,
        Date.now(),
        id,
      );
      return get(id);
    });
  }

  return {
    get,
    create,
    save,
    list: () =>
      db
        .prepare(
          `SELECT p.*,
      (SELECT count(*) FROM post_images WHERE post_id=p.id) AS image_count,
      (SELECT count(*) FROM post_groups WHERE post_id=p.id) AS group_count
      FROM posts p ORDER BY updated_at DESC,id`,
        )
        .all(),
    open: (id) => transaction(db, () => activate(id)),
    changeStatus(id, status) {
      get(id);
      if (!["draft", "archived"].includes(status))
        throw new Error("Trạng thái không hợp lệ.");
      db.prepare(
        "UPDATE posts SET status=?,is_current=CASE WHEN ?='archived' THEN 0 ELSE is_current END,updated_at=? WHERE id=?",
      ).run(status, status, Date.now(), id);
    },
  };
}

module.exports = { postsRepository };
