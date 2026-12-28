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
  completed: "Hoàn tất lượt",
  partial_failed: "Kết quả hỗn hợp",
  failed: "Thất bại",
  cancelled: "Đã hủy",
  interrupted: "Gián đoạn",
  prepared: "Đã chuẩn bị",
  confirmed_posted: "Đã đăng — người dùng xác nhận",
  sending: "Đang gửi",
  published: "Đã đăng",
  submit_clicked: "Đã bấm Đăng thành công",
  pending_review: "Chờ quản trị viên duyệt",
  unknown: "Chưa rõ kết quả",
};
const errors = {
  invalid_group: "Nhóm bị lưu trữ hoặc địa chỉ nhóm đã đổi.",
  fill_failed: "Không điền được bài. Kiểm tra tab Facebook.",
  image_unavailable: "Ảnh trong bản chụp bị thiếu hoặc không hợp lệ.",
  session_unavailable:
    "Phiên Facebook không khả dụng. Kiểm tra đăng nhập hoặc xác minh.",
  user_request: "Theo yêu cầu người dùng.",
  upload_unverified: "Không xác minh được ảnh đã tải lên đủ và nút Đăng đã sẵn sàng.",
  submit_rejected: "Facebook báo không thể đăng bài.",
  prepared_tab_limit: "Đã mở tối đa 5 tab chuẩn bị. Xử lý và đóng bớt tab trong Chrome/Edge rồi tiếp tục nhóm chờ.",
  publish_identity_unverified: "Page thực tế không khớp hoặc chưa xác minh được. Với lượt cũ chưa gắn Page, hãy hủy phần còn chờ và tạo lượt mới.",
  submit_unknown: "Không xác minh được kết quả sau khi bắt đầu gửi. Hãy kiểm tra Facebook trước khi thử lại.",
  posting_restricted: "Facebook báo hạn chế đăng. Lượt đã dừng; hãy kiểm tra trên Facebook.",
  destination_mismatch: "Tab không còn ở đúng nhóm đích.",
  navigation_failed: "Không mở được tab hoặc trang nhóm.",
  composer_unverified: "Không nhận diện được đúng một hộp thoại soạn bài đang hiển thị.",
  composer_changed: "Hộp thoại hoặc nút đã thay đổi trước khi gọi click.",
  editor_unverified: "Không nhận diện được đúng ô nhập nội dung.",
  text_mismatch: "Nội dung hiển thị không khớp bản chụp.",
  attachment_failed: "Không đính kèm được ảnh vào hộp thoại.",
  attachment_count: "Chưa xác minh được số ảnh đính kèm khớp bản chụp; chưa bấm Đăng.",
  upload_error: "Giao diện báo lỗi tải ảnh; chưa bấm Đăng.",
  upload_busy: "Hộp thoại vẫn báo đang tải ảnh.",
  upload_signal_missing: "Có ảnh đính kèm nhưng không thấy tín hiệu tải xong; chưa bấm Đăng.",
  button_missing: "Không tìm thấy nút Đăng trong hộp thoại.",
  button_ambiguous: "Có nhiều nút Đăng phù hợp trong hộp thoại.",
  button_hidden: "Nút Đăng không hiển thị.",
  button_disabled: "Nút Đăng vẫn bị vô hiệu hóa.",
  button_not_actionable: "Chưa thể thao tác với nút Đăng; nút có thể bị che hoặc đang thay đổi.",
  click_timeout: "Hết thời gian khi gọi click; không bấm lại.",
  click_failed: "Click báo lỗi; không bấm lại.",
  mode_mismatch: "Chế độ Worker và adapter không khớp.",
  hold: "Lượt đang tạm dừng.",
  cancel: "Đã nhận yêu cầu hủy trước khi gửi.",
  stop: "Tác vụ đã dừng trước khi gửi.",
  invalid: "Nhóm không còn hợp lệ trước khi gửi.",
};
const steps = {
  session: "Kiểm tra phiên Facebook", browser_lease: "Chờ quyền sử dụng trình duyệt",
  worker_mode: "Chế độ Worker đọc từ SQLite",
  adapter_mode: "Nhánh adapter", open_tab: "Mở tab", verify_group: "Xác minh nhóm đích",
  find_dialog: "Tìm hộp thoại", fill_text: "Điền và kiểm tra nội dung",
  attach_images: "Chuyển tệp vào ô chọn ảnh (chưa xác minh tải lên)",
  upload_policy: "Không xác minh số lượng ảnh trước khi đăng", wait_upload: "Chờ nếu giao diện báo đang tải ảnh",
  find_button: "Tìm nút Đăng", wait_button: "Chờ nút Đăng khả dụng",
  preflight: "Đối chiếu lần cuối", reserve_submit: "Ghi trạng thái trước submit",
  click: "Gọi click", verify_result: "Xác minh kết quả", worker_result: "Kết quả Worker",
};
const stepResults = { waiting: "Đang chờ", ok: "Đạt", failed: "Không đạt", skipped: "Bỏ qua" };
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
  sending: labels.sending,
  published: labels.published,
  submit_clicked: labels.submit_clicked,
  pending_review: labels.pending_review,
  unknown: labels.unknown,
};
const tone = (s) =>
  s === "failed"
    ? "red"
    : ["partial_failed", "pending_review", "unknown", "interrupted"].includes(s)
      ? "amber"
    : ["confirmed_posted", "published"].includes(s)
      ? "green"
      : "";
const count = (rows, ...statuses) =>
  rows.filter((t) => statuses.includes(t.status)).length;

function Summary({ targets }) {
  const prepared = count(targets, "prepared"),
    confirmed = count(targets, "confirmed_posted"),
    failed = count(targets, "failed");
  const cancelled = count(targets, "cancelled"),
    interrupted = count(targets, "interrupted"),
    published = count(targets, "published"),
    clicked = count(targets, "submit_clicked"),
    review = count(targets, "pending_review"),
    unknown = count(targets, "unknown");
  const processed = prepared + confirmed + failed + cancelled + interrupted + published + clicked + review + unknown;
  return (
    <div className="run-summary">
      <strong>Đã xử lý {processed.toLocaleString("vi-VN")}/{targets.length.toLocaleString("vi-VN")} nhóm</strong>
      {processed < targets.length && <progress
        aria-label="Số nhóm đã xử lý, không phải kết quả đăng"
        max={Math.max(1, targets.length)}
        value={processed}
      />}
      <p>
        {targets.length} nhóm · {prepared} đã chuẩn bị · {failed} lỗi · {cancelled}{" "}
        đã hủy · {interrupted} gián đoạn
      </p>
      {confirmed > 0 && <p>{confirmed} đã đăng — người dùng xác nhận</p>}
      {clicked > 0 && <p>{clicked} đã bấm Đăng thành công · Không xác minh xuất bản</p>}
      {(published > 0 || review > 0 || unknown > 0 || count(targets, "sending") > 0) && (
        <p>{published} đã đăng · {review} chờ duyệt · {unknown} chưa rõ · {count(targets, "sending")} đang gửi</p>
      )}
    </div>
  );
}

function RunDetail({ run, action, open, zone }) {
  const [selected, select] = React.useState([]);
  const [confirm, setConfirm] = React.useState(null);
  const [pending, setPending] = React.useState(false);
  const [filter, setFilter] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [traceId, setTraceId] = React.useState(null);
  const [showEvents, setShowEvents] = React.useState(false);
  const filtered = run.targets.filter(t =>
    (!filter || (filter === "attention" ? ["failed","unknown","interrupted"].includes(t.status) : t.status === filter)) &&
    (!search || t.name_snapshot.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"))));
  const lastPage = Math.max(0, Math.ceil(filtered.length / 50) - 1);
  const currentPage = Math.min(page,lastPage);
  const hasQueued = run.targets.some((t) => t.status === "queued");
  const retryable = run.targets.filter((t) =>
    ["failed", "interrupted", "unknown"].includes(t.status),
  );
  const selection = retryable.filter((t) => selected.includes(t.id));
  const targetSteps = new Map();
  for (const row of run.steps ?? []) {
    if (!targetSteps.has(row.target_id)) targetSteps.set(row.target_id, []);
    targetSteps.get(row.target_id).push(row);
  }
  const last = run.events.findLast(
    (e) => e.target_id === null && ["paused", "started"].includes(e.event_code),
  );
  function retry(targets) {
    const ids = targets.map((t) => t.id);
    if (targets.some((t) => ["interrupted","unknown"].includes(t.status)))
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
      <p>{run.mode === "publish" ? "Chế độ: Đăng lên Facebook" : "Chế độ: Chỉ chuẩn bị"}</p>
      {run.status === "paused" && errors[last?.reason_code] && (
          <p role="status">{errors[run.steps?.at(-1)?.reason] || errors[last.reason_code]}</p>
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
        {(hasQueued || (run.mode === "publish" && run.targets.some((t) => t.status === "running"))) && (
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
      {run.mode === "publish" && <p>{run.expected_page_id ? `Danh tính đã chốt: Page · ${run.expected_page_id}` : "Lượt cũ chưa gắn Page. Hủy nhóm còn chờ và tạo lượt mới từ bài viết; kết quả cũ vẫn giữ nguyên."}</p>}
      <div className="toolbar">
        <Search label="Tìm nhóm trong lượt" value={search} onChange={value => {setSearch(value); setPage(0);}} />
        <select aria-label="Trạng thái đích" value={filter} onChange={e => {setFilter(e.target.value); setPage(0);}}>
          <option value="">Tất cả nhóm</option>
          <option value="attention">Cần xử lý</option>
          {[...new Set(run.targets.map(t=>t.status))].map(status => <option key={status} value={status}>Lọc: {labels[status]}</option>)}
        </select>
        <span role="status">{filtered.length} nhóm · Trang {currentPage + 1}/{lastPage + 1}</span>
        <Button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Trang trước</Button>
        <Button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>Trang sau</Button>
      </div>
      {!filtered.length && <Empty title="Không có nhóm phù hợp" />}
      {filtered.slice(currentPage * 50, currentPage * 50 + 50).map((t) => {
        const traces = targetSteps.get(t.id) ?? [];
        const current = traces.at(-1);
        const clickStarted = traces.some((row) => row.attempt === t.attempt_count && row.step === "click");
        return (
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
              <p>{errors[t.error_code] || "Không thể xử lý bài."}</p>
            )}
            {current?.result === "waiting" && ["queued","running","sending"].includes(t.status) &&
              <small role="status">Đang chờ: {steps[current.step]}</small>}
            {run.mode === "publish" && traces.length > 0 && (
              <details onToggle={e => {if(e.currentTarget.open) setTraceId(t.id);}} open={traceId===t.id}>
                <summary>Chẩn đoán gửi · {clickStarted ? "Đã bắt đầu gọi click" : "Chưa ghi nhận gọi click"}</summary>
                <small>Lượt: {run.id} · Đích: {t.id}</small>
                {traceId===t.id && traces.map((row) => (
                  <div key={row.id}>
                    <small>{localTimestamp(row.occurred_at, zone, true)} · Lần {row.attempt} · {steps[row.step] || row.step}
                      {" — "}{stepResults[row.result]}{row.reason ? `: ${errors[row.reason] || row.reason}` : ""}</small>
                    {row.structure && <small>{JSON.stringify(row.structure)}</small>}
                  </div>
                ))}
              </details>
            )}
            {t.post_url && <small>Liên kết bài viết: {t.post_url}</small>}
          </div>
          <span className="push" />
          <div className="actions">
            <Badge tone={tone(t.status)}>{t.status === "running" ? "Đang chuẩn bị" : labels[t.status]}</Badge>
            <Button
              icon="ext"
              aria-label={"Mở " + t.name_snapshot}
              onClick={() => open(t.url_snapshot)}
            />
            {retryable.includes(t) && (
              <Button onClick={() => retry([t])}>Thử lại</Button>
            )}
            {["prepared","unknown"].includes(t.status) && (
              <Button onClick={() => setConfirm({ kind: "post", id: t.id })}>
                Xác nhận tôi đã đăng
              </Button>
            )}
          </div>
        </div>
      );})}
      <p>
        Việc xác nhận do người dùng thực hiện, không xác nhận Facebook đã duyệt
        hoặc xuất bản bài.
      </p>
      <details onToggle={e=>setShowEvents(e.currentTarget.open)}>
        <summary>Nhật ký sự kiện ({run.events.length})</summary>
        {showEvents && <small>Hiển thị tối đa 100 sự kiện gần đây.</small>}
        {showEvents && run.events.slice(-100).map((e) => (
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
              : "Bạn đã thấy bài được đăng trên Facebook?"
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

import { AccountWorkStatus } from "../components/BrowserWork";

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
  React.useEffect(() => {
    let timer;
    const unsubscribe = window.api.onQueueChanged(event => {
      if (event.error) setError("Worker không thể ghi kết quả. Kiểm tra hàng đợi trước khi tiếp tục.");
      if (!timer) timer = setTimeout(() => {timer = null; update();}, 450);
    });
    return () => {clearTimeout(timer); unsubscribe();};
  }, []);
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
          Error("Đã hủy nhóm chờ. Nếu đã bắt đầu gửi, ứng dụng tiếp tục ghi nhận kết quả."),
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
            : "Theo dõi các lượt chuẩn bị hoặc đăng được lưu trên máy."
        }
      />
      {!history && <AccountWorkStatus notify={notify}/>}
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
      {selected && (detail?.id === selected ? (
        <RunDetail key={selected} run={detail} action={action} open={open} zone={data.timezone} />
      ) : <p role="status">Đang tải chi tiết…</p>)}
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
                .filter(([s]) => !["prepared", "confirmed_posted", "sending", "published", "submit_clicked", "pending_review", "unknown"].includes(s))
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
                <small>{row.mode === "publish" ? "Đăng lên Facebook" : "Chỉ chuẩn bị"}</small>
                <Summary targets={row.targets} />
              </div>
              <Badge tone={tone(row.status)}>{labels[row.status]}</Badge>
              <Button onClick={() => selectRun(row.id)}>Chi tiết</Button>
            </div>
          ))
        )}
      </Panel>

    </>
  );
}
