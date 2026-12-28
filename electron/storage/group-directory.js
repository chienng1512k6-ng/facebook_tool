const { randomUUID } = require("node:crypto");
const { groupUrl } = require("../validation");
const { transaction } = require("./connection");
const fold = (value) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/đ/g, "d");

function groupDirectory(db) {
  db.function("fold_group", { deterministic: true }, fold);
  const columns =
    "g.id,g.name AS label,g.category_id AS folder,g.canonical_url AS url,g.selected AS enabled,g.members_label AS members,g.archived_at,(SELECT confirmed_source FROM chrome_joined_groups WHERE group_id=g.id) AS confirmed_source";
  function filter(input = {}) {
    const {
      query = "",
      category = "*",
      archived = false,
      joined = false,
    } = input;
    if (
      typeof query !== "string" ||
      query.length > 300 ||
      typeof category !== "string" ||
      typeof archived !== "boolean" ||
      typeof joined !== "boolean"
    )
      throw new Error("Bộ lọc nhóm không hợp lệ.");
    const term = fold(query.trim());
    return {
      where: `WHERE g.account_id=1 AND g.archived_at IS ${archived ? "NOT " : ""}NULL
     AND (?=0 OR EXISTS(SELECT 1 FROM chrome_joined_groups c WHERE c.group_id=g.id))
     AND (?='*' OR coalesce(g.category_id,'')=?) AND (?='' OR instr(fold_group(g.name),?)>0 OR instr(g.canonical_url,?)>0)`,
      args: [Number(joined), category, category, term, term, term],
    };
  }
  function page(input = {}) {
    const { where, args } = filter(input),
      size = input.size === 100 ? 100 : 50;
    let index =
      Number.isSafeInteger(input.page) && input.page >= 0 ? input.page : 0;
    const total = db
      .prepare("SELECT count(*) AS n FROM facebook_groups g " + where)
      .get(...args).n;
    index = Math.min(index, Math.max(0, Math.ceil(total / size) - 1));
    const rows = db
      .prepare(
        "SELECT " +
          columns +
          " FROM facebook_groups g " +
          where +
          " ORDER BY g.position,g.id LIMIT ? OFFSET ?",
      )
      .all(...args, size, index * size)
      .map((g) => ({ ...g, enabled: !!g.enabled }));
    return { rows, total, page: index, size };
  }
  const pending =
    db.prepare(`SELECT 1 FROM schedule_groups sg JOIN schedules s ON s.id=sg.schedule_id
   WHERE sg.group_id=? AND s.status IN ('scheduled','missed') LIMIT 1`);
  const find = db.prepare(
    "SELECT id,canonical_url,archived_at FROM facebook_groups WHERE id=?",
  );
  function upsert(group) {
    if (
      !group ||
      typeof group.label !== "string" ||
      !group.label.trim() ||
      group.label.length > 500 ||
      typeof group.url !== "string" ||
      typeof group.folder !== "string"
    )
      throw new Error("Thông tin nhóm không hợp lệ.");
    const url = groupUrl(group.url);
    return transaction(db, () => {
      const other = db
        .prepare("SELECT id FROM facebook_groups WHERE canonical_url=?")
        .get(url);
      if (other && other.id !== group.id)
        throw new Error("Nhóm Facebook này đã tồn tại.");
      const segment = url.split("/").pop();
      if (
        /^[1-9]\d*$/.test(segment) &&
        db
          .prepare(
            "SELECT id FROM facebook_groups WHERE legacy_gid=? AND id<>? LIMIT 1",
          )
          .get(segment, group.id ?? "")
      )
        throw new Error("ID Facebook này đã thuộc một nhóm khác.");
      if (
        group.folder &&
        !db
          .prepare("SELECT id FROM group_categories WHERE id=?")
          .get(group.folder)
      )
        throw new Error("Danh mục không còn tồn tại.");
      if (group.id !== undefined) {
        if (typeof group.id !== "string")
          throw new Error("ID nhóm không hợp lệ.");
        const prior = find.get(group.id);
        if (!prior || prior.archived_at !== null)
          throw new Error("Nhóm không khả dụng.");
        if (prior.canonical_url !== url && pending.get(group.id))
          throw new Error(
            "Hãy sửa hoặc hủy lịch liên quan trước khi đổi URL nhóm.",
          );
        // A numeric ID is tied to its URL. Do not carry it onto a different destination.
        db.prepare(
          `UPDATE facebook_groups SET name=?,category_id=?,legacy_gid=CASE WHEN canonical_url=? THEN legacy_gid ELSE ? END,
         canonical_url=?,updated_at=max(updated_at,?) WHERE id=?`,
        ).run(
          group.label.trim(),
          group.folder || null,
          url,
          url.split("/").pop(),
          url,
          Date.now(),
          group.id,
        );
        return group.id;
      }
      const id = randomUUID(),
        now = Date.now();
      db.prepare(
        `INSERT INTO facebook_groups(id,name,canonical_url,category_id,legacy_gid,selected,position,created_at,updated_at)
       VALUES(?,?,?,?,?,0,(SELECT coalesce(max(position),-1)+1 FROM facebook_groups),?,?)`,
      ).run(
        id,
        group.label.trim(),
        url,
        group.folder || null,
        url.split("/").pop(),
        now,
        now,
      );
      return id;
    });
  }
  function batch({ ids, kind, value } = {}) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 20000 ||
      ids.some((id) => typeof id !== "string" || !id.trim())
    )
      throw new Error("Danh sách nhóm không hợp lệ.");
    const unique = [...new Set(ids)],
      now = Date.now();
    return transaction(db, () => {
      let update, args;
      if (kind === "restore") {
        update = "archived_at=NULL,selected=0";
        args = [];
      } else if (kind === "archive") {
        if (unique.some((id) => pending.get(id)))
          throw new Error(
            "Không lưu trữ nhóm đang thuộc lịch chờ hoặc lịch bị lỡ. Không nhóm nào bị thay đổi.",
          );
        update = "archived_at=?,selected=0";
        args = [now];
      } else if (kind === "category") {
        if (
          typeof value !== "string" ||
          (value &&
            !db
              .prepare("SELECT id FROM group_categories WHERE id=?")
              .get(value))
        )
          throw new Error("Danh mục không hợp lệ.");
        update = "category_id=?";
        args = [value || null];
      } else if (kind === "default" && typeof value === "boolean") {
        update = "selected=?";
        args = [Number(value)];
      } else throw new Error("Thao tác nhóm không hợp lệ.");
      const stmt = db.prepare(
        "UPDATE facebook_groups SET " +
          update +
          ",updated_at=max(updated_at,?) WHERE account_id=1 AND id=? AND archived_at IS " +
          (kind === "restore" ? "NOT NULL" : "NULL"),
      );
      return unique.reduce(
        (count, id) => count + Number(stmt.run(...args, now, id).changes),
        0,
      );
    });
  }
  return {
    page,
    upsert,
    batch,
    activeMatches(input) {
      const { where, args } = filter({ ...input, archived: false, joined: false });
      return db.prepare(
        "SELECT g.id,g.name AS label,g.canonical_url AS url,g.archived_at FROM facebook_groups g " +
        where + " ORDER BY g.position,g.id",
      ).all(...args);
    },
    ids(input) {
      const { where, args } = filter(input);
      return db
        .prepare(
          "SELECT id FROM facebook_groups g " +
            where +
            " ORDER BY g.position,g.id",
        )
        .all(...args)
        .map((g) => g.id);
    },
  };
}

module.exports = { groupDirectory };
