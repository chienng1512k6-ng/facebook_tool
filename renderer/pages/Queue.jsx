import {
  Intro,
  Panel,
  Button,
  Badge,
  Empty,
  Modal,
  Search,
} from "../components/ui";
import { localTimestamp } from "../utils/status";

const labels = {
  queued: "Chờ xử lý",
  running: "Đang xử lý",
  paused: "Tạm dừng",
  completed: "Hoàn tất chuẩn bị",
  partial_failed: "Kết quả hỗn hợp",
  failed: "Thất bại",
  cancelled: "Đã hủy",
  interrupted: "Gián đoạn",
  prepared: "Đã chuẩn bị",
  confirmed_posted: "Người dùng xác nhận đã đăng",
};
const errors = {
  invalid_group: "Nhóm bị lưu trữ hoặc địa chỉ nhóm đã đổi.",
  fill_failed: "Không điền được bài. Kiểm tra tab Facebook.",
  image_unavailable: "Ảnh trong bản chụp bị thiếu hoặc không hợp lệ.",
  session_unavailable:
    "Phiên Facebook không khả dụng. Kiểm tra đăng nhập hoặc xác minh.",
  user_request: "Theo yêu cầu người dùng.",
};
const events = {
  created: "Đưa vào hàng đợi",
  started: "Bắt đầu hoặc tiếp tục",
  paused: "Tạm dừng",
  completed: "Kết thúc lượt",
  prepared: labels.prepared,
  confirmed_posted: labels.confirmed_posted,
  failed: labels.failed,
  cancelled: labels.cancelled,
  interrupted: labels.interrupted,
};
const tone = (s) =>
  s === "failed"
    ? "red"
    : ["prepared", "confirmed_posted", "completed"].includes(s)
      ? "green"
      : "";
const count = (rows, ...statuses) =>
  rows.filter((t) => statuses.includes(t.status)).length;

function Summary({ targets }) {
  const good = count(targets, "prepared", "confirmed_posted"),
    failed = count(targets, "failed");
  const cancelled = count(targets, "cancelled"),
    interrupted = count(targets, "interrupted");
  return (
    <>
      <progress
        aria-label="Tiến độ nhóm"
        max={Math.max(1, targets.length)}
        value={good + failed + cancelled + interrupted}
      />
      <p>
        {targets.length} nhóm · {good} đã chuẩn bị · {failed} lỗi · {cancelled}{" "}
        đã hủy · {interrupted} gián đoạn
      </p>
    </>
  );
}

function RunDetail({ run, action, open, zone }) {
  const [selected, select] = React.useState([]);
  const [confirm, setConfirm] = React.useState(null);
  const [pending, setPending] = React.useState(false);
  const hasQueued = run.targets.some((t) => t.status === "queued");
  const retryable = run.targets.filter((t) =>
    ["failed", "interrupted"].includes(t.status),
  );
  const selection = retryable.filter((t) => selected.includes(t.id));
  const last = run.events.findLast(
    (e) => e.target_id === null && ["paused", "started"].includes(e.event_code),
  );
  function retry(targets) {
    const ids = targets.map((t) => t.id);
    if (targets.some((t) => t.status === "interrupted"))
      setConfirm({ kind: "retry", ids });
    else action("retryTargets", run.id, ids, false);
  }
  async function submit() {
    setPending(true);
    try {
      const success =
        confirm.kind === "retry"
          ? await action("retryTargets", run.id, confirm.ids, true)
          : await action("confirmPosted", run.id, confirm.id);
      if (success) setConfirm(null);
    } finally {
      setPending(false);
    }
  }
  return (
    <Panel
      title={run.title_snapshot || "Bài chưa đặt tên"}
      action={<Badge tone={tone(run.status)}>{labels[run.status]}</Badge>}
    >
      <Summary targets={run.targets} />
      {run.status === "paused" &&
        last?.reason_code === "session_unavailable" && (
          <p role="status">{errors.session_unavailable}</p>
        )}
      <div className="actions">
        {["queued", "running"].includes(run.status) && (
          <Button onClick={() => action("pauseRun", run.id)}>Tạm dừng</Button>
        )}
        {hasQueued && ["paused", "interrupted"].includes(run.status) && (
          <Button onClick={() => action("resumeRun", run.id)}>
            Tiếp tục nhóm chờ
          </Button>
        )}
        {hasQueued && (
          <Button onClick={() => action("cancelPending", run.id)}>
            Hủy nhóm chưa chạy
          </Button>
        )}
        {!!selection.length && (
          <Button onClick={() => retry(selection)}>
            Thử lại nhóm đã chọn ({selection.length})
          </Button>
        )}
      </div>
      <p className="bodytext">{run.body_snapshot}</p>
      <div className="gallery">
        {run.images.map((image, i) => (
          <img key={i} src={image.preview} alt={image.name} />
        ))}
      </div>
      {run.targets.map((t) => (
        <div key={t.id} className="listrow">
          {retryable.includes(t) && (
            <input
              type="checkbox"
              aria-label={"Chọn thử lại " + t.name_snapshot}
              checked={selected.includes(t.id)}
              onChange={() =>
                select((ids) =>
                  ids.includes(t.id)
                    ? ids.filter((id) => id !== t.id)
                    : [...ids, t.id],
                )
              }
            />
          )}
          <div>
            <strong>{t.name_snapshot}</strong>
            <small>
              {t.attempt_count} lần thử
              {t.finished_at ? " · " + localTimestamp(t.finished_at, zone) : ""}
            </small>
            {t.confirmed_at && (
              <small>Xác nhận: {localTimestamp(t.confirmed_at, zone)}</small>
            )}
            {t.error_code && (
              <p>{errors[t.error_code] || "Không thể chuẩn bị bài."}</p>
            )}
          </div>
          <span className="push" />
          <div className="actions">
            <Badge tone={tone(t.status)}>{labels[t.status]}</Badge>
            <Button
              icon="ext"
              aria-label={"Mở " + t.name_snapshot}
              onClick={() => open(t.url_snapshot)}
            />
            {retryable.includes(t) && (
              <Button onClick={() => retry([t])}>Thử lại</Button>
            )}
            {t.status === "prepared" && (
              <Button onClick={() => setConfirm({ kind: "post", id: t.id })}>
                Xác nhận tôi đã đăng
              </Button>
            )}
          </div>
        </div>
      ))}
      <p>
        Việc xác nhận do người dùng thực hiện, không xác nhận Facebook đã duyệt
        hoặc xuất bản bài.
      </p>
      <details>
        <summary>Nhật ký sự kiện ({run.events.length})</summary>
        {run.events.map((e) => (
          <div className="listrow" key={e.id}>
            <span>{localTimestamp(e.occurred_at, zone)}</span>
            <span>
              {e.actor === "user" ? "Người dùng" : "Hệ thống"} ·{" "}
              {events[e.event_code]}
            </span>
            {e.target_id && (
              <span>
                {run.targets.find((t) => t.id === e.target_id)?.name_snapshot}
              </span>
            )}
            {e.reason_code && <small>{errors[e.reason_code]}</small>}
          </div>
        ))}
      </details>
      {confirm && (
        <Modal
          title={
            confirm.kind === "retry"
              ? "Kiểm tra tab Facebook trước khi thử lại"
              : "Bạn đã nhấn Đăng trên Facebook?"
          }
          close={() => setConfirm(null)}
        >
          <p>
            {confirm.kind === "retry"
              ? "Kết quả lần trước chưa xác định. Hãy kiểm tra để không tạo nội dung trùng."
              : "Thao tác này chỉ lưu xác nhận của bạn; không gửi lệnh đăng lên Facebook."}
          </p>
          <Button primary disabled={pending} onClick={submit}>
            {confirm.kind === "retry"
              ? "Đã kiểm tra, thử lại"
              : "Xác nhận đã đăng"}
          </Button>
        </Modal>
      )}
    </Panel>
  );
}

function dateBoundary(value, zone, next = false) {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  const midnight = Date.UTC(y, m - 1, d + Number(next));
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    timeZoneName: "longOffset",
  });
  const offsetAt = (ms) => {
    const offset = formatter
      .formatToParts(ms)
      .find((p) => p.type === "timeZoneName").value;
    const match = offset.match(/([+-])(\d\d):(\d\d)/);
    return match
      ? (match[1] === "-" ? -1 : 1) * (+match[2] * 60 + +match[3]) * 60000
      : 0;
  };
  return midnight - offsetAt(midnight - offsetAt(midnight));
}

export function QueuePage({ page, runId, setRunId, data, notify, open }) {
  const history = page === "history";
  const [rows, setRows] = React.useState(null),
    [detail, setDetail] = React.useState(null);
  const [selected, select] = React.useState(history ? null : runId);
  const [error, setError] = React.useState(""),
    [revision, update] = React.useReducer((n) => n + 1, 0);
  const [query, setQuery] = React.useState(""),
    [status, setStatus] = React.useState("");
  const [from, setFrom] = React.useState(""),
    [to, setTo] = React.useState("");
  React.useEffect(
    () =>
      window.api.onQueueChanged((event) => {
        if (event.error)
          setError(
            "Worker không thể ghi kết quả. Kiểm tra hàng đợi trước khi tiếp tục.",
          );
        update();
      }),
    [],
  );
  React.useEffect(() => {
    let valid = true;
    const zone = data.timezone;
    const list = history
      ? window.api.listHistory({
          query,
          status,
          from: dateBoundary(from, zone),
          to: dateBoundary(to, zone, true),
        })
      : window.api.listQueue();
    list
      .then((result) => {
        if (valid) setRows(result);
      })
      .catch(() => {
        if (valid)
          setError(
            "Không đọc được danh sách lượt. Kiểm tra khoảng ngày nếu có.",
          );
      });
    if (selected)
      window.api
        .runDetail(selected)
        .then((result) => {
          if (valid) setDetail(result);
        })
        .catch(() => {
          if (valid) setError("Không đọc được chi tiết lượt.");
        });
    return () => {
      valid = false;
    };
  }, [history, selected, query, status, from, to, data.timezone, revision]);
  function selectRun(id) {
    select(id);
    setDetail(null);
    if (!history) setRunId(id);
  }
  async function action(method, ...args) {
    try {
      const result = await window.api[method](...args);
      if (result?.inFlight)
        notify(
          Error("Đã hủy nhóm chờ. Nhóm đang chạy vẫn được phép hoàn tất."),
        );
      update();
      return true;
    } catch (err) {
      notify(err);
      return false;
    }
  }
  return (
    <>
      <Intro
        title={history ? "Lịch sử" : "Hàng đợi"}
        detail={
          history
            ? "Tra cứu bản chụp và kết quả từng lượt."
            : "Theo dõi lượt chuẩn bị được lưu trên máy."
        }
      />
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            onClick={() => {
              setError("");
              update();
            }}
          >
            Tải lại
          </Button>
        </p>
      )}
      <Panel
        title={history ? "Các lượt đã ghi nhận" : "Các lượt chưa hoàn tất"}
      >
        {history && (
          <div className="toolbar">
            <Search
              label="Tìm tên bài hoặc nhóm"
              value={query}
              onChange={setQuery}
            />
            <select
              aria-label="Trạng thái lượt"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(labels)
                .filter(([s]) => !["prepared", "confirmed_posted"].includes(s))
                .map(([s, label]) => (
                  <option key={s} value={s}>
                    {label}
                  </option>
                ))}
            </select>
            <label>
              Từ ngày{" "}
              <input
                aria-label="Từ ngày"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              Đến ngày{" "}
              <input
                aria-label="Đến ngày"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
        )}
        {rows === null ? (
          <p role="status">Đang tải lượt…</p>
        ) : !rows.length ? (
          <Empty title="Chưa có lượt xử lý phù hợp" icon="layers" />
        ) : (
          rows.map((row) => (
            <div className="listrow" key={row.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{row.title_snapshot || "Bài chưa đặt tên"}</strong>
                <small>{localTimestamp(row.created_at, data.timezone)}</small>
                <Summary targets={row.targets} />
              </div>
              <Badge tone={tone(row.status)}>{labels[row.status]}</Badge>
              <Button onClick={() => selectRun(row.id)}>Chi tiết</Button>
            </div>
          ))
        )}
      </Panel>
      {selected &&
        (detail?.id === selected ? (
          <RunDetail
            key={selected}
            run={detail}
            action={action}
            open={open}
            zone={data.timezone}
          />
        ) : (
          <p role="status">Đang tải chi tiết…</p>
        ))}
    </>
  );
}
