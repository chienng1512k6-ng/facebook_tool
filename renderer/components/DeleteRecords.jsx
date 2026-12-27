import { Button, Modal } from "./ui";

export function useRecordSelection() {
  const [selected, setSelected] = React.useState(new Set());
  function toggle(id) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const clearDeleted = (results) =>
    setSelected((previous) => {
      const next = new Set(previous);
      for (const row of results)
        if (row.status !== "blocked") next.delete(row.id);
      return next;
    });
  return {
    selected,
    toggle,
    setMany(ids, checked) {
      setSelected((previous) => {
        const next = new Set(previous);
        for (const id of ids) checked ? next.add(id) : next.delete(id);
        return next;
      });
    },
    clearDeleted,
    clear: () => setSelected(new Set()),
  };
}

export function DeleteRecords({
  title,
  description,
  ids,
  close,
  remove,
  notify,
  onDone,
  confirmLabel = "Xóa vĩnh viễn",
}) {
  const [busy, setBusy] = React.useState(false),
    [result, setResult] = React.useState(null),
    [page, setPage] = React.useState(0);
  const inFlight = React.useRef(false);
  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const rows = await remove(ids);
      setResult(rows);
      await onDone?.(rows);
    } catch (error) {
      notify(error);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const dismiss = () => {
    if (!inFlight.current) close();
  };
  const labels = {
    deleted: "Đã xóa vĩnh viễn",
    blocked: "Không thể xóa",
    missing: "Không còn tồn tại",
  };
  const totals = result
    ? result.reduce(
        (counts, row) => {
          counts[row.status]++;
          return counts;
        },
        { deleted: 0, blocked: 0, missing: 0 },
      )
    : null;
  return (
    <Modal title={result ? "Kết quả xóa" : title} close={dismiss}>
      {result ? (
        <div>
          <p role="status">
            Đã xóa {totals.deleted} · Bị chặn {totals.blocked} · Không còn{" "}
            {totals.missing}
          </p>
          <div className="group-picker-rows">
            {result.slice(page * 50, (page + 1) * 50).map((row) => (
              <div className="listrow" key={row.id}>
                <div>
                  <strong>{row.label}</strong>
                  <small>{labels[row.status]}</small>
                  {row.detail && <small>{row.detail}</small>}
                  {row.reasons.length > 0 && (
                    <ul>
                      {row.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </div>
          {result.length > 50 && (
            <div className="actions">
              <Button disabled={!page} onClick={() => setPage(page - 1)}>
                Trang trước
              </Button>
              <span>
                Trang {page + 1}/{Math.ceil(result.length / 50)}
              </span>
              <Button
                disabled={(page + 1) * 50 >= result.length}
                onClick={() => setPage(page + 1)}
              >
                Trang sau
              </Button>
            </div>
          )}
          <Button onClick={dismiss} disabled={busy}>
            Đóng kết quả
          </Button>
        </div>
      ) : (
        <>
          <p>{description}</p>
          <p>
            <strong>{ids.length} bản ghi được chọn.</strong> Thao tác không thể
            hoàn tác.
          </p>
          <p>Bản ghi bị ràng buộc sẽ được giữ và báo lý do.</p>
          <div className="actions">
            <Button onClick={dismiss} disabled={busy}>
              Hủy
            </Button>
            <Button
              className="btn danger"
              icon="trash"
              onClick={confirm}
              disabled={busy}
            >
              {busy ? "Đang kiểm tra và xóa…" : confirmLabel}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
