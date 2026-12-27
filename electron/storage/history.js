const { pathToFileURL } = require("node:url");
const { assetPath } = require("./media");
const { runStatuses } = require("./queue-repository");

function historyService(repo, dir) {
  function list(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options))
      throw new Error("Bộ lọc lịch sử không hợp lệ.");
    const {
      query = "",
      status = "",
      from = null,
      to = null,
      active = false,
    } = options;
    if (
      typeof query !== "string" ||
      query.length > 300 ||
      typeof status !== "string" ||
      (status && !runStatuses.includes(status)) ||
      [from, to].some(
        (value) =>
          value !== null && (!Number.isSafeInteger(value) || value < 0),
      ) ||
      (from !== null && to !== null && from >= to) ||
      typeof active !== "boolean"
    )
      throw new Error("Bộ lọc lịch sử không hợp lệ.");
    const term = query.trim().toLocaleLowerCase("vi");
    const rows = repo.db
      .prepare(
        `SELECT id,title_snapshot,status,mode,created_at,started_at,finished_at FROM runs
      WHERE (?='' OR status=?) AND (? IS NULL OR created_at>=?) AND (? IS NULL OR created_at<?)
      AND (?=0 OR status IN ('queued','running','paused','interrupted')) ORDER BY created_at DESC,rowid DESC`,
      )
      .all(status, status, from, from, to, to, Number(active));
    return rows
      .map((row) => ({ ...row, targets: repo.targets(row.id) }))
      .filter(
        (row) =>
          !term ||
          row.title_snapshot.toLocaleLowerCase("vi").includes(term) ||
          row.targets.some((target) =>
            target.name_snapshot.toLocaleLowerCase("vi").includes(term),
          ),
      );
  }
  function detail(id) {
    const run = repo.run(id);
    const images = JSON.parse(run.images_snapshot_json).map((asset) => ({
      name: asset.original_name,
      preview: pathToFileURL(assetPath(dir, asset.asset_key, asset.mime)).href,
    }));
    return {
      ...run,
      images,
      targets: repo.targets(id),
      events: repo.events(id),
      steps: repo.db.prepare("SELECT * FROM execution_steps WHERE run_id=? ORDER BY id")
        .all(id).map((row) => ({ ...row, structure: JSON.parse(row.structure) })),
    };
  }
  return {
    list,
    detail,
    target: (id, targetId) => {
      repo.run(id);
      const row = repo.targets(id).find((t) => t.id === targetId);
      if (!row) throw new Error("Không tìm thấy tác vụ.");
      return row;
    },
  };
}
module.exports = { historyService };
