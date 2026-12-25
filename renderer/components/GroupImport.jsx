import { Button, Modal } from "./ui";

const labels = {
  new: "Nhóm mới",
  update: "Có thể cập nhật",
  existing: "Đã tồn tại",
  duplicate: "Trùng trong nguồn",
  error: "Lỗi",
  pending: "Cần bổ sung URL",
};
const reportLabels = { ...labels, new: "Đã thêm", update: "Đã cập nhật" };

export function GroupImport({ close, notify, onImported }) {
  const [text, setText] = React.useState(""),
    [preview, setPreview] = React.useState(null),
    [busy, setBusy] = React.useState(false);
  const [page, setPage] = React.useState(0),
    [status, setStatus] = React.useState(""),
    [rows, setRows] = React.useState(null);
  const [progress, setProgress] = React.useState(null),
    [exported, setExported] = React.useState(false);
  const active = React.useRef(false);
  React.useEffect(() => window.api.onGroupImportProgress(setProgress), []);
  React.useEffect(() => {
    if (!preview) return;
    let live = true;
    window.api
      .groupImportPage(preview.token, status, page)
      .then((value) => {
        if (live) setRows(value);
      })
      .catch((err) => {
        if (live) notify(err);
      });
    return () => {
      live = false;
    };
  }, [preview, status, page]);
  async function run(fn) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      notify(err);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  function inspect(load) {
    run(async () => {
      const info = await load();
      if (info) {
        setPreview(info);
        setRows(null);
        setPage(0);
        setStatus("");
        setProgress(null);
        setExported(false);
      }
    });
  }
  const labelsForView = preview?.importedAt ? reportLabels : labels;
  return (
    <Modal
      title="Nhập nhóm Facebook"
      close={() => {
        if (!active.current) close();
      }}
    >
      <p>
        Chọn JSON, CSV hoặc TXT riêng của danh sách nhóm. Không cần đăng nhập
        Facebook.
      </p>
      {!preview && (
        <>
          <Button
            icon="folder"
            disabled={busy}
            onClick={() => inspect(window.api.importGroupFile)}
          >
            Chọn tệp JSON, CSV hoặc TXT
          </Button>
          <label className="field">
            Hoặc dán mỗi URL nhóm trên một dòng
            <textarea value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <Button
            disabled={busy || !text.trim()}
            onClick={() => inspect(() => window.api.previewGroupUrls(text))}
          >
            Xem trước URL
          </Button>
        </>
      )}
      {busy && (
        <p role="status">
          {progress
            ? "Đang xử lý " + progress.done + " / " + progress.total + " dòng…"
            : "Đang xử lý dữ liệu…"}
        </p>
      )}
      {busy && progress && (
        <progress
          aria-label="Tiến trình nhập"
          value={progress.done}
          max={progress.total}
        />
      )}
      {preview && (
        <>
          <h3>{preview.importedAt ? "Kết quả nhập" : "Xem trước dữ liệu"}</h3>
          <dl className="import-counts">
            {Object.keys(labels).map((key) => (
              <React.Fragment key={key}>
                <dt>{labelsForView[key]}</dt>
                <dd>{preview.counts[key]}</dd>
              </React.Fragment>
            ))}
          </dl>
          <p>
            Nhóm mới không được chọn mặc định. Nhóm thiếu URL không được thêm;
            có thể lưu báo cáo rồi bổ sung và nhập lại.
          </p>
          <select
            aria-label="Lọc kết quả nhập"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Tất cả dòng</option>
            {Object.keys(labels).map((key) => (
              <option key={key} value={key}>
                {labelsForView[key]}
              </option>
            ))}
          </select>
          <div className="group-picker-rows import-rows">
            {rows?.rows.map((r) => (
              <div className="listrow" key={r.line}>
                <div>
                  <strong>{r.name || r.url || "Dòng " + r.line}</strong>
                  <small>
                    {labelsForView[r.status]}
                    {r.reason ? " · " + r.reason : ""}
                  </small>
                  {r.facebookId && <small>ID: {r.facebookId}</small>}
                  {r.joinedAt !== null && r.joinedAt !== undefined && (
                    <small>Ngày tham gia trong nguồn: {r.joinedAt}</small>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="actions">
            <Button disabled={!page || busy} onClick={() => setPage(page - 1)}>
              Trang trước
            </Button>
            <span>Trang {page + 1}</span>
            <Button
              disabled={busy || (page + 1) * 50 >= (rows?.total ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              Trang sau
            </Button>
          </div>
          <div className="actions">
            <Button
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setRows(null);
                setProgress(null);
              }}
            >
              Đổi nguồn
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                run(async () =>
                  setExported(
                    await window.api.exportGroupImport(preview.token),
                  ),
                )
              }
            >
              Lưu báo cáo JSON
            </Button>
            {!preview.importedAt && (
              <Button
                primary
                disabled={
                  busy || (!preview.counts.new && !preview.counts.update)
                }
                onClick={() =>
                  run(async () => {
                    setProgress(null);
                    setPreview(
                      await window.api.commitGroupImport(preview.token),
                    );
                    await onImported();
                  })
                }
              >
                Xác nhận nhập
              </Button>
            )}
          </div>
          {exported && <p role="status">Đã lưu báo cáo.</p>}
        </>
      )}
    </Modal>
  );
}
