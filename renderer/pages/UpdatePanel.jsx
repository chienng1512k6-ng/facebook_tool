import { Button, Panel } from "../components/ui";

const labels = {
  disabled: "Chỉ hỗ trợ cập nhật trên bản Windows cài bằng bộ cài NSIS. Bản phát triển và win-unpacked không kiểm tra cập nhật.",
  idle: "Chưa kiểm tra cập nhật.",
  checking: "Đang kiểm tra…",
  latest: "Bạn đang dùng phiên bản mới nhất.",
  available: "Có bản cập nhật mới.",
  downloading: "Đang tải bản cập nhật…",
  ready: "Đã tải và xác minh. Sẵn sàng cài.",
  installing: "Đang chuẩn bị khởi động lại để cập nhật…",
  error: "Không kiểm tra được cập nhật.",
};

export function UpdatePanel({ install }) {
  const [state, setState] = React.useState(null);
  const [localError, setLocalError] = React.useState("");
  const [acting, setActing] = React.useState(false);
  const pending = React.useRef(false);
  React.useEffect(() => {
    let mounted = true;
    let received = false;
    const unsubscribe = window.api.onUpdateChanged(value => {
      received = true;
      setState(value);
    });
    window.api.updateState().then(value => {
      if (mounted && !received) setState(value);
    }).catch(() => {
      if (mounted) setLocalError("Không đọc được trạng thái cập nhật.");
    });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  async function act(action) {
    if (pending.current) return;
    pending.current = true;
    setActing(true);
    setLocalError("");
    try {
      setState(await action());
    } catch (error) {
      setLocalError(error.message || "Không thực hiện được thao tác cập nhật.");
    } finally {
      pending.current = false;
      setActing(false);
    }
  }

  const status = state?.status;
  return (
    <Panel title="Cập nhật ứng dụng">
      {state && <p>Phiên bản đang dùng: <strong>{state.version}</strong></p>}
      <p role="status">{labels[status] ?? (localError ? "" : "Đang đọc trạng thái cập nhật…")}</p>
      {state?.nextVersion && <p>Phiên bản mới: <strong>{state.nextVersion}</strong></p>}
      {state?.notes && <details><summary>Ghi chú phát hành</summary>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{state.notes}</p>
      </details>}
      {status === "downloading" && (
        <progress aria-label="Tiến độ tải cập nhật" value={state.percent} max={100} />
      )}
      {(localError || state?.message) && <p role="alert">{localError || state.message}</p>}
      <div className="actions">
        {["idle", "latest", "available", "error"].includes(status) && (
          <Button disabled={acting} onClick={() => act(window.api.checkUpdate)}>Kiểm tra cập nhật</Button>
        )}
        {status === "available" && (
          <Button primary disabled={acting} onClick={() => act(window.api.downloadUpdate)}>Tải bản cập nhật</Button>
        )}
        {status === "ready" && (
          <Button primary disabled={acting} onClick={() => act(install)}>Khởi động lại để cập nhật</Button>
        )}
      </div>
    </Panel>
  );
}
