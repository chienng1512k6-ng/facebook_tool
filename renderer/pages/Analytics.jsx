import { Button, Panel, Empty } from "../components/ui";
import { localTimestamp } from "../utils/status";

const categories = [
  ["prepared", "Đã chuẩn bị", "#2563eb"],
  ["published", "Đã đăng", "#15803d"],
  ["submit_clicked", "Đã bấm Đăng thành công", "#0f766e"],
  ["pending_review", "Chờ duyệt", "#a16207"],
  ["unknown", "Chưa rõ", "#475569"],
  ["confirmed_posted", "Xác nhận đã đăng", "#15803d"],
  ["failed", "Thất bại", "#dc2626"],
];
const labels = {
  created: "Tạo lượt",
  started: "Bắt đầu",
  prepared: "Đã chuẩn bị",
  sending: "Đang gửi",
  published: "Đã đăng",
  submit_clicked: "Đã bấm Đăng thành công",
  pending_review: "Chờ duyệt",
  unknown: "Chưa rõ kết quả",
  confirmed_posted: "Người dùng xác nhận đã đăng",
  failed: "Thất bại",
  cancelled: "Đã hủy",
  paused: "Tạm dừng",
  interrupted: "Gián đoạn",
  completed: "Kết thúc lượt",
};

export function Analytics({ data, openRun, openSchedule, go }) {
  const [hidden, setHidden] = React.useState(new Set());
  const [days, setDays] = React.useState(7),
    [result, setResult] = React.useState(null),
    [error, setError] = React.useState(false);
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    const stop = window.api.onScheduleChanged(refresh),
      queue = window.api.onQueueChanged(refresh);
    return () => {
      stop();
      queue();
    };
  }, []);
  React.useEffect(() => {
    let current = true;
    window.api
      .dashboard(days)
      .then((value) => {
        if (current) {
          setResult(value);
          setError(false);
        }
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [days, revision, data]);
  if (error)
    return (
      <p role="alert">
        Không tải được thống kê. <Button onClick={refresh}>Thử lại</Button>
      </p>
    );
  if (!result) return <p role="status">Đang tải thống kê…</p>;
  const { counts, totals, series, upcoming, recent } = result;
  const metrics = [
    ["upcoming", "Lịch sắp tới", "schedule"],
    ["missed", "Lịch bị lỡ", "schedule"],
    ["queued", "Lượt đang chờ", "queue"],
    ["running", "Lượt đang xử lý", "queue"],
  ];
  const shown = categories.filter(([key]) => !hidden.has(key));
  const maximum = Math.max(
    1,
    ...series.flatMap((day) => shown.map(([key]) => day[key])),
  );
  return (
    <>
      <div className="stats analytics-stats">
        {metrics.map(([key, label, page]) => (
          <button className="stat" key={key} onClick={() => go(page)}>
            <span>
              {label}
              <strong>{counts[key].toLocaleString("vi-VN")}</strong>
            </span>
          </button>
        ))}
      </div>
      <div className="columns dashboard-priority">
        <Panel title="Lịch sắp tới">
          {!upcoming.length ? (
            <Empty title="Chưa có lịch sắp tới"><Button onClick={() => go("compose")}>Chọn bài để lên lịch</Button></Empty>
          ) : (
            upcoming.map((s) => (
              <div className="listrow" key={s.id}>
                <div>
                  <strong>{s.title_snapshot || "Bài chưa đặt tên"}</strong>
                  <small>{localTimestamp(s.due_at, s.timezone)}</small>
                </div>
                <span className="push" />
                <Button onClick={() => openSchedule(s.id)}>Chi tiết</Button>
              </div>
            ))
          )}
        </Panel>
        <Panel title="Hoạt động gần đây" action={<Button onClick={() => go("history")}>Xem lịch sử</Button>}>
          {!recent.length ? (
            <Empty title="Chưa có hoạt động" />
          ) : (
            recent.slice(0, 4).map((e) => (
              <div className="listrow" key={e.id}>
                <div>
                  <strong>
                    {labels[e.event_code] ?? "Hoạt động"} ·{" "}
                    {e.name_snapshot || e.title_snapshot || "Bài chưa đặt tên"}
                  </strong>
                  <small>{localTimestamp(e.occurred_at, data.timezone)}</small>
                </div>
                <span className="push" />
                <Button onClick={() => openRun(e.run_id)}>Mở lượt</Button>
              </div>
            ))
          )}
        </Panel>
      </div>
      <Panel
        title="Hoạt động theo ngày"
        action={
          <select
            aria-label="Khoảng thống kê"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>7 ngày gần đây</option>
            <option value={30}>30 ngày gần đây</option>
          </select>
        }
      >
        <p>
          Mỗi chỉ số đếm tác vụ nhóm khác nhau trong khoảng chọn. Một nhóm có
          thể có cả lần thất bại và lần chuẩn bị thành công.
        </p>
        <div className="actions chart-legend" aria-label="Chuỗi biểu đồ">
          {categories.map(([key, label, color]) => (
            <Button key={key} aria-pressed={!hidden.has(key)}
              onClick={() => setHidden((previous) => {
                const next = new Set(previous);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                return next;
              })}>
              <span className="swatch" style={{ background: color }} aria-hidden="true" />
              {label} <strong>{totals[key].toLocaleString("vi-VN")}</strong>
            </Button>
          ))}
        </div>
        <div
          className="activity-chart"
          aria-label="Biểu đồ hoạt động theo ngày"
        >
          <div className="chart-axis" aria-hidden="true"><span>{maximum}</span><span>0</span></div>
          {series.map((day, i) => (
            <div
              className="activity-day"
              key={day.date}
              title={
                day.date +
                " · " +
                categories
                  .map(([key, label]) => label + ": " + day[key])
                  .join(" · ")
              }
            >
              <div>
                {shown.map(([key, label, color]) => (
                  <i
                    key={key}
                    aria-label={label + " " + day[key]}
                    title={`${day.date} · ${label}: ${day[key].toLocaleString("vi-VN")}`}
                    style={{
                      background: color,
                      height: (100 * day[key]) / maximum + "%",
                    }}
                  />
                ))}
              </div>
              <small>
                {series.length === 7 || i % 5 === 0 || i === series.length - 1
                  ? day.date.slice(5).split("-").reverse().join("/")
                  : "\u00a0"}
              </small>
            </div>
          ))}
        </div>
      </Panel>

    </>
  );
}
