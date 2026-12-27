import { Button, Field, Modal } from "./ui";

export function ChromeGroups({ close, onDone, notify }) {
  const [tabs, setTabs] = React.useState([]),
    [tab, setTab] = React.useState(""),
    [source, setSource] = React.useState("");
  const [busy, setBusy] = React.useState(false),
    [loading, setLoading] = React.useState(false);
  const [result, setResult] = React.useState(null),
    [error, setError] = React.useState("");
  const active = React.useRef(false);
  React.useEffect(() => window.api.onChromeGroupsProgress(setResult), []);
  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setTabs(await window.api.chromeGroupTabs());
      setTab("");
    } catch (err) {
      setError(
        err.message.replace(
          /^Error invoking remote method '[^']+': (?:Error: )?/,
          "",
        ),
      );
    } finally {
      setLoading(false);
    }
  }
  React.useEffect(() => {
    refresh();
  }, []);
  async function start() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const final = await window.api.startChromeGroups(tab, source.trim());
      setResult(final);
      await onDone();
    } catch (err) {
      notify(err);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const labels = {
    reading: "Đang đọc",
    waiting: "Đang chờ tải",
    stopped: "Đã dừng",
    error: "Lỗi",
  };
  return (
    <Modal
      title="Lấy nhóm từ Chrome"
      close={() => {
        if (!active.current) close();
      }}
    >
      <p>
        Hãy đăng nhập và mở danh sách nhóm đã tham gia trong Chrome của ứng
        dụng.
      </p>
      <p>
        Chỉ thu thập tự động trong phạm vi Meta cho phép. Ứng dụng không xác
        minh Page ID từ tên bạn nhập.
      </p>
      <Button disabled={loading || busy} onClick={refresh}>
        Làm mới danh sách tab
      </Button>
      {loading && <p role="status">Đang kiểm tra tab…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !tabs.length && (
        <p>
          Không có tab Facebook trong Chrome do ứng dụng quản lý. Phiên Edge
          hoặc Chrome cá nhân không được sử dụng.
        </p>
      )}
      <Field label="Tab Facebook">
        <select
          value={tab}
          onChange={(e) => setTab(e.target.value)}
          disabled={busy || loading}
        >
          <option value="">Chọn tab đang hiển thị danh sách nhóm</option>
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || "Facebook"} — {t.url}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Nguồn do người dùng xác nhận">
        <input
          maxLength={120}
          disabled={busy}
          value={source}
          placeholder="Tên Profile hoặc Fanpage đang hoạt động"
          onChange={(e) => setSource(e.target.value)}
        />
      </Field>
      {busy && (
        <p role="status">{labels[result?.status] || "Đang kiểm tra nguồn"}…</p>
      )}
      {result && (
        <div aria-live="polite">
          {result.tab && (
            <p>Tab đang đọc: {result.tab.title || "Facebook"} — {result.tab.url}</p>
          )}
          <p>
            Đọc được: {result.read} · Thêm: {result.added} · Đã tồn tại:{" "}
            {result.existing} · Không hợp lệ: {result.invalid} · Lượt gặp trùng:{" "}
            {result.duplicate}
          </p>
          {result.reason && (
            <p>
              {labels[result.status]}: {result.reason}
            </p>
          )}
          {result.diagnostic && (
            <details open>
              <summary>Chẩn đoán nhận diện danh sách</summary>
              <p>Tiêu đề liên quan: {result.diagnostic.headings.join(" · ") || "Không tìm thấy"}</p>
              <p>Vùng ứng viên: {result.diagnostic.candidateCount} · Phù hợp: {result.diagnostic.regions}</p>
              {result.diagnostic.candidates.length > 0 && (
                <ul>
                  {result.diagnostic.candidates.map((item, index) => (
                    <li key={index}>
                      {item.via} — {item.title}: {item.reason} ({item.links} liên kết nhóm hợp lệ)
                    </li>
                  ))}
                </ul>
              )}
              {result.diagnostic.candidateCount > result.diagnostic.candidates.length && (
                <p>Chỉ hiển thị 12 ứng viên đầu tiên.</p>
              )}
            </details>
          )}
        </div>
      )}
      <div className="actions">
        <Button
          primary
          disabled={busy || loading || !tab || !source.trim()}
          onClick={start}
        >
          Bắt đầu đọc
        </Button>
        <Button
          disabled={!busy}
          onClick={() => window.api.stopChromeGroups().catch(notify)}
        >
          Dừng
        </Button>
      </div>
      <p>
        Nhóm đã ghi được giữ khi dừng. Số đọc được không khẳng định đã lấy đủ
        mọi nhóm.
      </p>
    </Modal>
  );
}
