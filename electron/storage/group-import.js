const { randomUUID } = require("node:crypto");
const { groupUrl } = require("../validation");
const { transaction } = require("./connection");

const numeric = (value) =>
  typeof value === "string" && /^[1-9]\d*$/.test(value)
    ? value
    : Number.isSafeInteger(value) && value > 0
      ? String(value)
      : null;
const slug = (url) => url.slice(url.lastIndexOf("/") + 1);
const field = (r, ...keys) =>
  keys
    .map((key) => r[key])
    .find((v) => v !== undefined && v !== null && v !== "");
function csv(text) {
  const rows = [];
  let row = [],
    value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += c;
    } else if (c === "," || c === "\n" || c === "\r") {
      row.push(value);
      value = "";
      closed = false;
      if (c !== ",") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        if (row.some((cell) => cell.trim())) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !value && !closed) quoted = true;
    else if (c === '"' || closed)
      throw new Error("CSV có dấu ngoặc kép không hợp lệ.");
    else value += c;
  }
  if (quoted) throw new Error("CSV thiếu dấu ngoặc kép đóng.");
  row.push(value);
  if (row.some((cell) => cell.trim())) rows.push(row);
  const headers = rows
    .shift()
    ?.map((h) => h.trim().toLowerCase().replace(/ /g, "_"));
  if (
    !headers ||
    new Set(headers).size !== headers.length ||
    !headers.some((h) =>
      [
        "name",
        "group_name",
        "title",
        "url",
        "group_url",
        "link",
        "id",
        "group_id",
        "facebook_id",
      ].includes(h),
    )
  )
    throw new Error("CSV cần hàng tiêu đề, ví dụ name,url,group_id,joined_at.");
  return rows.map((cells) =>
    cells.length !== headers.length
      ? null
      : Object.fromEntries(headers.map((h, i) => [h, cells[i].trim()])),
  );
}

function parse(text, format) {
  text = text.replace(/^\uFEFF/, "");
  let rows;
  if (format === "csv") rows = csv(text);
  else if (format === "urls")
    rows = text
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  else if (format === "json") {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("Tệp JSON không hợp lệ.");
    }
    rows = Array.isArray(value)
      ? value
      : (value?.groups ??
        value?.groups_joined ??
        value?.groups_you_have_joined ??
        value?.group_memberships);
  } else throw new Error("Định dạng nguồn không hỗ trợ.");
  if (!Array.isArray(rows))
    throw new Error(
      "Không nhận diện được danh sách nhóm trong tệp. Chỉ chọn JSON riêng của nhóm hoặc chuyển sang CSV.",
    );
  if (rows.length > 20000) throw new Error("Tối đa 20.000 dòng mỗi lần nhập.");
  return rows.map((original, i) => {
    const r = typeof original === "string" ? { url: original } : original;
    if (!r || typeof r !== "object" || Array.isArray(r))
      return { line: i + 1, error: "Dòng không đúng định dạng." };
    const rawName = field(r, "name", "group_name", "title");
    const name =
      typeof rawName === "string" ? rawName.trim().slice(0, 500) : "";
    // Retain only the explicit join field; a generic event timestamp is not proof of joining.
    const date = field(
      r,
      "joined_at",
      "join_time",
      "joined_timestamp",
      "joinedAt",
    );
    const joinedAt =
      typeof date === "string"
        ? date.slice(0, 100)
        : Number.isSafeInteger(date)
          ? date
          : null;
    const rawUrl = field(r, "url", "group_url", "href", "link");
    const rawId = field(r, "group_id", "facebook_id", "facebookId", "id");
    let url = null;
    if (rawUrl !== undefined) {
      try {
        if (typeof rawUrl !== "string") throw new Error();
        url = groupUrl(rawUrl.trim());
      } catch {
        return {
          line: i + 1,
          name,
          joinedAt,
          error: "URL không phải liên kết nhóm hợp lệ.",
        };
      }
    }
    const id = numeric(rawId) ?? (url ? numeric(slug(url)) : null);
    if (rawId !== undefined && !numeric(rawId))
      return {
        line: i + 1,
        name,
        url,
        joinedAt,
        error: "ID phải là chuỗi số hoặc số nguyên an toàn.",
      };
    if (url && numeric(slug(url)) && numeric(slug(url)) !== id)
      return { line: i + 1, name, url, joinedAt, error: "ID không khớp URL." };
    return { line: i + 1, name, url, facebookId: id, joinedAt };
  });
}

function classify(db, rows) {
  const byUrl = new Map(),
    byId = new Map();
  for (const g of db
    .prepare("SELECT id,name,canonical_url,legacy_gid FROM facebook_groups")
    .all()) {
    byUrl.set(g.canonical_url, g);
    const id = numeric(slug(g.canonical_url)) ?? numeric(g.legacy_gid);
    if (id) byId.set(id, byId.has(id) ? false : g);
  }
  const seen = new Map(),
    keys = new Set();
  const all = rows.map((row) => {
    const emit = (status, reason, group) => ({ ...row, status, reason, group });
    if (row.error) return emit("error", row.error);
    const exact = byUrl.get(row.url),
      match = byId.get(row.facebookId);
    if (
      match === false ||
      (exact && match && exact.id !== match.id) ||
      (exact &&
        row.facebookId &&
        numeric(exact.legacy_gid) &&
        numeric(exact.legacy_gid) !== row.facebookId)
    )
      return emit("error", "Định danh xung đột với nhóm đã lưu.");
    const existing = exact || match;
    if (!existing && !row.url)
      return emit("pending", "Cần URL nhóm có thể xác minh.");
    const key = existing?.id || row.url;
    if (
      seen.has(key) &&
      seen.get(key) &&
      row.facebookId &&
      seen.get(key) !== row.facebookId
    )
      return emit("error", "Hai dòng cùng URL nhưng khác ID.");
    if (seen.has(key) || (row.facebookId && keys.has(row.facebookId)))
      return emit("duplicate", "Trùng trong tệp.");
    seen.set(key, row.facebookId);
    if (row.facebookId) keys.add(row.facebookId);
    if (!existing) return emit("new", null);
    if (
      (row.name && row.name !== existing.name) ||
      (row.facebookId && row.facebookId !== existing.legacy_gid)
    )
      return emit("update", null, existing.id);
    return emit("existing", null, existing.id);
  });
  const counts = {
    new: 0,
    update: 0,
    existing: 0,
    duplicate: 0,
    error: 0,
    pending: 0,
  };
  for (const row of all) counts[row.status]++;
  return { counts, all };
}

function saveImport(db, rows, progress = () => {}, chromeSource) {
  return transaction(db, () => {
    const result = classify(db, rows),
      now = Date.now();
    let position = db
      .prepare(
        "SELECT coalesce(max(position),-1)+1 AS next FROM facebook_groups",
      )
      .get().next;
    const add = db.prepare(
      "INSERT INTO facebook_groups(id,name,canonical_url,legacy_gid,selected,position,created_at,updated_at) VALUES(?,?,?,?,0,?,?,?)",
    );
    const update = db.prepare(
      "UPDATE facebook_groups SET name=coalesce(?,name),legacy_gid=coalesce(?,legacy_gid),updated_at=max(updated_at,?) WHERE id=?",
    );
    const observe = chromeSource
      ? db.prepare(`INSERT INTO chrome_joined_groups VALUES(?,?,?)
      ON CONFLICT(group_id) DO UPDATE SET confirmed_source=excluded.confirmed_source,observed_at=excluded.observed_at`)
      : null;
    result.all.forEach((row, i) => {
      const groupId = row.status === "new" ? randomUUID() : row.group;
      if (row.status === "new")
        add.run(
          groupId,
          row.name || row.url,
          row.url,
          row.facebookId,
          position++,
          now,
          now,
        );
      if (row.status === "update" && !observe)
        update.run(row.name || null, row.facebookId, now, row.group);
      if (
        observe &&
        groupId &&
        ["new", "existing", "update"].includes(row.status)
      )
        observe.run(groupId, chromeSource, now);
      if ((i + 1) % 500 === 0) progress(i + 1, result.all.length);
    });
    return { ...result, importedAt: now };
  });
}

module.exports = { parse, classify, saveImport, numeric, slug };
