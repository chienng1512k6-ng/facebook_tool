const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const { groupDirectory } = require("./storage/group-directory");
const { randomUUID } = require("node:crypto");
const { parse, classify, saveImport } = require("./storage/group-import");

const db = new DatabaseSync(workerData.dbFile);
db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1200");
const directory = groupDirectory(db);
const {deleteRecords}=require('./storage/deletion');
let preview;
const stats = () => ({
  token: preview.token,
  counts: preview.result.counts,
  importedAt: preview.result.importedAt,
});
function get(token) {
  if (!preview || token !== preview.token)
    throw new Error("Bản xem trước không còn hiệu lực.");
  return preview;
}

parentPort.on("message", ({ id, action, input }) => {
  try {
    let result;
    if(action==="directory-delete")result=deleteRecords(db,"groups",input);
    else if(action==="chrome-import")result=saveImport(db,parse(JSON.stringify(input.rows),"json"),undefined,input.source).counts;
    else if (action === "directory-page") result = directory.page(input);
    else if (action === "directory-ids") result = directory.ids(input);
    else if (action === "directory-active-matches") result = directory.activeMatches(input);
    else if (action === "directory-batch") result = directory.batch(input);
    else if (action === "preview") {
      const { file, format, text } = input;
      if (file && fs.statSync(file).size > 10_000_000)
        throw new Error("Tệp vượt quá 10 MB.");
      const source = file
        ? new TextDecoder("utf-8", { fatal: true }).decode(
            fs.readFileSync(file),
          )
        : text;
      if (typeof source !== "string" || source.length > 10_000_000)
        throw new Error("Nguồn nhập không hợp lệ hoặc quá lớn.");
      const rows = parse(source, format);
      preview = { token: randomUUID(), rows, result: classify(db, rows) };
      result = stats();
    } else {
      const current = get(input.token);
      if (action === "page") {
        const rows = input.status
          ? current.result.all.filter((r) => r.status === input.status)
          : current.result.all;
        const page =
          Number.isSafeInteger(input.page) && input.page >= 0 ? input.page : 0;
        result = {
          total: rows.length,
          rows: rows.slice(page * 50, (page + 1) * 50),
        };
      } else if (action === "commit") {
        if (!current.result.importedAt) {
          current.result = saveImport(db, current.rows, (done, total) =>
            parentPort.postMessage({ progress: { done, total } }),
          );
        }
        result = stats();
      } else if (action === "report") {
        fs.writeFileSync(
          input.file,
          JSON.stringify(
            {
              counts: current.result.counts,
              importedAt: current.result.importedAt ?? null,
              groups: current.result.all.map(
                ({
                  line,
                  name,
                  url,
                  facebookId,
                  joinedAt,
                  status,
                  reason,
                }) => ({
                  line,
                  name,
                  url,
                  facebookId,
                  joinedAt,
                  status,
                  reason,
                }),
              ),
            },
            null,
            2,
          ),
          "utf8",
        );
        result = true;
      } else throw new Error("Thao tác nhập không hợp lệ.");
    }
    parentPort.postMessage({ id, result });
  } catch (error) {
    const message = error.code
      ? "Không thể đọc hoặc ghi dữ liệu. Kiểm tra UTF-8, tệp và kết nối SQLite."
      : error.message;
    parentPort.postMessage({ id, error: message });
  }
});
