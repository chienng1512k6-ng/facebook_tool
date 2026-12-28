import {
  Intro,
  Panel,
  Button,
  Field,
  Modal,
  Search,
  Badge,
  Empty,
} from "../components/ui";
import { DeleteRecords, useRecordSelection } from "../components/DeleteRecords";
import { GroupPicker } from "../components/GroupBrowser";
import { WorkDelay, validDelay } from "../components/BrowserWork";
import { localTimestamp } from "../utils/status";
import { localParts, shiftDay, dateKey } from "../utils/calendar-time";

const labels = {
  scheduled: "Đã lên lịch",
  missed: "Lịch bị lỡ",
  cancelled: "Đã hủy",
  dispatched: "Đã chuyển vào hàng đợi",
};
const editable = (row) => ["scheduled", "missed"].includes(row.status);

export function ScheduleForm({
  post,
  photos,
  row,
  data,
  close,
  notify,
  onSaved,
}) {
  const zone = row?.timezone ?? data.timezone;
  const initial = localParts(
    row && row.due_at > Date.now() ? row.due_at : Date.now() + 3600000,
    zone,
  );
  const [date, setDate] = React.useState(initial.date),
    [time, setTime] = React.useState(initial.time);
  const [title, setTitle] = React.useState(row?.title_snapshot ?? post.title),
    [body, setBody] = React.useState(row?.body_snapshot ?? post.body);
  const [groups, setGroups] = React.useState(() =>
    (row?.groups ?? post.groups).filter((g) => g.archived_at === null),
  );
  const [picker, setPicker] = React.useState(false);
  const [mode, setMode] = React.useState(row?.mode ?? "prepare");
  const [postDelay,setPostDelay] = React.useState(row?.post_delay ?? 180);
  const [refreshImages, setRefresh] = React.useState(false),
    [busy, setBusy] = React.useState(false);
  const gallery = row ? (refreshImages ? photos : row.images) : photos;
  const inFlight = React.useRef(false);
  const formId = React.useId();
  const [discard, setDiscard] = React.useState(false);
  const signature = JSON.stringify([date,time,mode,postDelay,title,body,refreshImages,groups.map(g=>g.id)]);
  const savedSignature = React.useRef(signature);
  async function submit(e) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!validDelay(postDelay)) return notify(Error("Khoảng nghỉ phải từ 1 giây đến 24 giờ."));
    inFlight.current = true;
    setBusy(true);
    const input = {
      date,
      time,
      groupIds: groups.map((g) => g.id),
      title,
      body,
      refreshImages,
      mode,
      postDelay,
    };
    try {
      const id = row
        ? await window.api.updateSchedule(row.id, input)
        : await window.api.createSchedule({ ...input, postId: post.id });
      onSaved(id);
    } catch (err) {
      notify(err);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <Modal
        title={row ? "Chỉnh sửa lịch" : "Lên lịch đăng"}
        className="schedule-dialog"
        close={() => {
          if (inFlight.current) return;
          if (signature !== savedSignature.current) setDiscard(true);
          else close();
        }}
        footer={<button form={formId} className="btn primary" disabled={busy || !groups.length || !body.trim()}>
          {busy ? "Đang lưu…" : mode === "publish" ? `Lưu lịch đăng lên ${groups.length} nhóm` : "Lưu lịch"}
        </button>}
      >
        <form id={formId} onSubmit={submit}>
          <p>Lịch cần ứng dụng đang mở và phiên Facebook sẵn sàng. Lịch bị lỡ không tự chạy bù.</p>
          {(!groups.length || !body.trim()) && <p role="status">Cần có nội dung và ít nhất một nhóm để lưu.</p>}
          <div className="actions">
            <Field label="Ngày thực hiện">
              <input
                required
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="Giờ thực hiện">
              <input
                required
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </Field>
          </div>
          <p>Múi giờ: {zone}.</p>
          <Field label="Chế độ khi đến hạn">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="prepare">Chỉ chuẩn bị</option>
              <option value="publish">Đăng lên Facebook</option>
            </select>
          </Field>
          {mode === "publish" && <>
            <p>Đến hạn, ứng dụng sẽ đăng lên {groups.length} nhóm theo bản chụp lịch.</p>
            <WorkDelay value={postDelay} onChange={setPostDelay} />
          </>}
          {row ? (
            <>
              <Field label="Tiêu đề lịch">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              <Field label="Nội dung lịch">
                <textarea
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </Field>
            </>
          ) : (
            <>
              <strong>{title || "Bài chưa đặt tên"}</strong>
              <p className="bodytext">{body}</p>
            </>
          )}
          {row && (
            <label>
              <input
                type="checkbox"
                checked={refreshImages}
                onChange={(e) => setRefresh(e.target.checked)}
              />{" "}
              Thay bằng ảnh hiện tại của bài nguồn
            </label>
          )}
          <p>Ảnh theo thứ tự đã chọn ({gallery.length})</p>
          <div className="gallery">
            {gallery.map((img, i) => (
              <img key={i} src={img.preview} title={img.name} alt={img.name} />
            ))}
          </div>
          <div className="row">
            <strong>Nhóm của lịch ({groups.length})</strong>
            <Button onClick={() => setPicker(true)}>Chọn nhóm</Button>
          </div>
          {groups.length > 0 && (
            <p>
              {groups
                .slice(0, 6)
                .map((g) => g.label ?? g.name)
                .join(", ")}
              {groups.length > 6
                ? " · Và " + (groups.length - 6) + " nhóm khác"
                : ""}
            </p>
          )}
        </form>
      </Modal>
      {discard && <Modal title="Bỏ thay đổi chưa lưu?" close={() => setDiscard(false)}>
        <Button onClick={() => setDiscard(false)}>Tiếp tục chỉnh sửa</Button>
        <Button onClick={close}>Bỏ thay đổi</Button>
      </Modal>}
      {picker && (
        <GroupPicker
          folders={data.folders}
          selected={groups}
          close={() => setPicker(false)}
          confirm={(rows) => {
            setGroups(rows);
            setPicker(false);
          }}
        />
      )}
    </>
  );
}

function Calendar({ rows, zone, month, setMonth, day, setDay }) {
  const start = month + "-01",
    ms = Date.parse(start + "T00:00Z");
  const offset = (new Date(ms).getUTCDay() + 6) % 7;
  const first = shiftDay(start, -offset);
  function move(step) {
    const d = new Date(ms);
    d.setUTCMonth(d.getUTCMonth() + step);
    setMonth(dateKey(d.getTime()).slice(0, 7));
    setDay("");
  }
  return (
    <>
      <div className="row calendar-controls">
        <div className="actions">
          <Button aria-label="Tháng trước" onClick={() => move(-1)}>
            ←
          </Button>
          <strong>
            Tháng {month.slice(5)}/{month.slice(0, 4)}
          </strong>
          <Button aria-label="Tháng sau" onClick={() => move(1)}>
            →
          </Button>
        </div>
        <Button
          onClick={() => {
            setMonth(localParts(Date.now(), zone).date.slice(0, 7));
            setDay("");
          }}
        >
          Tháng hiện tại
        </Button>
      </div>
      <div className="calendar">
        {["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"].map(
          (d) => (
            <strong key={d}>{d}</strong>
          ),
        )}
        {Array.from({ length: 42 }, (_, i) => {
          const date = shiftDay(first, i);
          if (!date.startsWith(month))
            return (
              <span
                key={date}
                aria-hidden="true"
                className="calendar-outside"
              />
            );
          const entries = rows.filter(
            (s) => localParts(s.due_at, zone).date === date,
          );
          return (
            <button
              key={date}
              type="button"
              aria-pressed={day === date}
              aria-label={
                "Ngày " +
                date.split("-").reverse().join("/") +
                " · " +
                entries.length +
                " lịch"
              }
              onClick={() => setDay(day === date ? "" : date)}
            >
              <b>{Number(date.slice(-2))}</b>
              {entries.slice(0, 2).map((s) => (
                <span key={s.id} title={s.title_snapshot}>
                  {localParts(s.due_at, zone).time} ·{" "}
                  {s.title_snapshot || "Bài chưa đặt tên"}
                </span>
              ))}
              {entries.length > 2 && <small>+{entries.length - 2} lịch</small>}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function Schedules({
  data,
  notify,
  go,
  openRun,
  scheduleId,
  setScheduleId,
  removeRecords,
}) {
  const [rows, setRows] = React.useState(null),
    [detail, setDetail] = React.useState(null),
    [error, setError] = React.useState("");
  const [query, setQuery] = React.useState(""),
    [status, setStatus] = React.useState(""),
    [reverse, setReverse] = React.useState(false);
  const [from, setFrom] = React.useState(""),
    [to, setTo] = React.useState("");
  const [calendar, setCalendar] = React.useState(false),
    [month, setMonth] = React.useState(
      localParts(Date.now(), data.timezone).date.slice(0, 7),
    );
  const [day, setDay] = React.useState(""),
    [edit, setEdit] = React.useState(null),
    [cancel, setCancel] = React.useState(false);
  const [revision, update] = React.useReducer((n) => n + 1, 0),
    [busy, setBusy] = React.useState(false);
  const selection = useRecordSelection();
  const [deletion, setDeletion] = React.useState(null);
  const actionLock = React.useRef(false);
  React.useEffect(() => window.api.onScheduleChanged(update), []);
  React.useEffect(() => {
    let live = true;
    window.api
      .listSchedules()
      .then((result) => {
        if (live) {
          setRows(result);
          setError("");
        }
      })
      .catch(() => {
        if (live) setError("Không tải được danh sách lịch.");
      });
    if (scheduleId)
      window.api
        .scheduleDetail(scheduleId)
        .then((result) => {
          if (live) setDetail(result);
        })
        .catch(() => {
          if (live) setError("Không tải được chi tiết lịch.");
        });
    return () => {
      live = false;
    };
  }, [revision, scheduleId]);
  const filtered = (rows ?? []).filter((row) => {
    const date = localParts(row.due_at, data.timezone).date;
    return (
      row.title_snapshot
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()) &&
      (!status || status === row.status) &&
      (!from || date >= from) &&
      (!to || date <= to)
    );
  });
  if (reverse) filtered.reverse();
  async function action(task) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    try {
      await task();
      update();
    } catch (err) {
      notify(err);
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  const [confirmMissed, setConfirmMissed] = React.useState(false);
  function choose(id) {
    setDetail(null);
    setScheduleId(id);
  }
  return (
    <>
      <Intro
        title="Lịch đăng bài"
        detail="Lịch một lần, theo chế độ đăng hoặc chỉ chuẩn bị đã chọn khi lưu."
      >
        <Button primary icon="plus" onClick={() => go("compose")}>Tạo lịch đăng</Button>
      </Intro>
      <Panel title="Các lịch đã lưu">
        {selection.selected.size > 0 && <div className="actions selection-bar">
          <strong>Đã chọn {selection.selected.size} lịch</strong>
          <Button disabled={!selection.selected.size} onClick={selection.clear}>
            Bỏ chọn lịch
          </Button>
          <Button
            icon="trash"
            disabled={!selection.selected.size}
            onClick={() => setDeletion([...selection.selected])}
          >
            Xóa vĩnh viễn lịch đã chọn
          </Button>
        </div>}
        <div className="toolbar schedule-view">
          <div className="actions segmented" role="group" aria-label="Chế độ xem lịch">
          <Button aria-pressed={!calendar} onClick={() => setCalendar(false)}>
            Danh sách
          </Button>
          <Button aria-pressed={calendar} onClick={() => setCalendar(true)}>
            Lịch tháng
          </Button>
          </div>
          <small>Múi giờ hiển thị: {data.timezone}</small>
        </div>
        <div className="toolbar">
          <Search label="Tìm theo tên bài" value={query} onChange={setQuery} />
          <select
            aria-label="Lọc trạng thái lịch"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <label>
            Từ{" "}
            <input
              aria-label="Từ ngày lên lịch"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            Đến{" "}
            <input
              aria-label="Đến ngày lên lịch"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <Button onClick={() => setReverse(!reverse)}>
            {reverse ? "Mới nhất trước" : "Sớm nhất trước"}
          </Button>
        </div>
        {error && (
          <p role="alert">
            {error} <Button onClick={update}>Tải lại</Button>
          </p>
        )}
        {calendar && (
          <Calendar
            rows={filtered}
            zone={data.timezone}
            {...{ month, setMonth, day, setDay }}
          />
        )}
        {day && calendar && (
          <p>Lịch ngày {day.split("-").reverse().join("/")}</p>
        )}
        {rows === null && !error ? <p role="status">Đang tải lịch…</p> : null}
        {(!calendar || day) &&
          filtered
            .filter(
              (s) =>
                !calendar || localParts(s.due_at, data.timezone).date === day,
            )
            .map((s) => (
              <div className="listrow" key={s.id}>
                <input
                  type="checkbox"
                  aria-label={
                    "Chọn lịch " + (s.title_snapshot || "chưa đặt tên")
                  }
                  disabled={!!s.run_id || s.status === "dispatched"}
                  title={s.run_id || s.status === "dispatched" ? "Lịch đã chuyển vào hàng đợi không thể chọn để xóa" : undefined}
                  checked={selection.selected.has(s.id)}
                  onChange={() => selection.toggle(s.id)}
                />
                <div>
                  <strong>{s.title_snapshot || "Bài chưa đặt tên"}</strong>
                  <small>
                    {localTimestamp(s.due_at, s.timezone)} · {s.timezone}
                  </small>
                  <small>
                    {s.image_count} ảnh · {s.group_count} nhóm · Tạo{" "}
                    {localTimestamp(s.created_at, data.timezone)}
                  </small>
                </div>
                <span className="push" />
                <Badge>{labels[s.status]}</Badge>
                <Button onClick={() => choose(s.id)}>Chi tiết</Button>
                {!s.run_id && s.status !== "dispatched" && (
                  <Button
                    icon="trash"
                    aria-label={
                      "Xóa vĩnh viễn lịch " +
                      (s.title_snapshot || "chưa đặt tên")
                    }
                    onClick={() => setDeletion([s.id])}
                  />
                )}
                {s.run_id && (
                  <Button onClick={() => openRun(s.run_id)}>Mở lượt</Button>
                )}
              </div>
            ))}
        {rows !== null &&
          (!calendar || day) &&
          !filtered.some(
            (s) =>
              !calendar || localParts(s.due_at, data.timezone).date === day,
          ) && <Empty icon="calendar" title="Không có lịch phù hợp" />}
      </Panel>
      {detail && detail.id === scheduleId && (
        <Panel
          title={detail.title_snapshot || "Bài chưa đặt tên"}
          action={<Badge>{labels[detail.status]}</Badge>}
        >
          <p>
            {localTimestamp(detail.due_at, detail.timezone)} · {detail.timezone}
          </p>
          <p className="bodytext">{detail.body_snapshot}</p>
          <div className="gallery">
            {detail.images.map((img, i) => (
              <img key={i} src={img.preview} alt={img.name} />
            ))}
          </div>
          <p>Nhóm: {detail.groups.map((g) => g.name).join(", ")}</p>
          <p>{detail.mode === "publish" ? "Chế độ: Đăng lên Facebook" : "Chế độ: Chỉ chuẩn bị"}</p>
          {detail.mode === "publish" && <p>{detail.expected_page_id ? `Danh tính đã chốt: Page · ${detail.expected_page_id}` : "Lịch cũ chưa gắn Page. Chỉnh sửa và lưu lại để xác nhận Page trước khi chạy."}</p>}
          {detail.issue && <p role="alert">{detail.issue}</p>}
          {editable(detail) && (
            <div className="actions">
              <Button
                disabled={busy}
                onClick={() =>
                  action(async () =>
                    setEdit(await window.api.listImages(detail.post_id)),
                  )
                }
              >
                Chỉnh sửa lịch
              </Button>
              {detail.status === "missed" && (
                <Button
                  primary
                  disabled={busy || !!detail.issue || (detail.mode === "publish" && !detail.expected_page_id)}
                  onClick={() => setConfirmMissed(true)}
                >
                  {detail.mode === "publish" ? `Đăng ngay lên ${detail.groups.length} nhóm` : "Chuẩn bị ngay"}
                </Button>
              )}
              <Button disabled={busy} onClick={() => setCancel(true)}>
                {detail.status === "missed" ? "Bỏ qua" : "Hủy lịch"}
              </Button>
            </div>
          )}
          {detail.run_id && (
            <Button onClick={() => openRun(detail.run_id)}>
              Mở lượt xử lý
            </Button>
          )}
        </Panel>
      )}
      {confirmMissed && detail && <Modal title="Chạy lịch bị lỡ?" close={() => setConfirmMissed(false)}>
        <p>{detail.mode === "publish" ? "Đăng" : "Chỉ chuẩn bị"} cho {detail.groups.length} nhóm theo bản chụp lịch.</p>
        <Button primary disabled={busy} onClick={() => action(async () => {
          const id = await window.api.prepareMissed(detail.id);
          setConfirmMissed(false);
          openRun(id);
        })}>Xác nhận chạy lịch</Button>
      </Modal>}
      {deletion && (
        <DeleteRecords
          title="Xóa vĩnh viễn lịch?"
          description="Chỉ xóa lịch chưa sinh lượt. Không xóa bài nguồn hoặc tệp ảnh."
          ids={deletion}
          close={() => setDeletion(null)}
          remove={(ids) => removeRecords("schedules", ids)}
          notify={notify}
          onDone={(rows) => {
            selection.clearDeleted(rows);
            if (
              rows.some(
                (row) => row.id === scheduleId && row.status !== "blocked",
              )
            ) {
              setScheduleId(null);
              setDetail(null);
              setError("");
            }
            update();
          }}
        />
      )}
      {edit && detail && (
        <ScheduleForm
          row={detail}
          photos={edit}
          data={data}
          notify={notify}
          close={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            update();
          }}
        />
      )}
      {cancel && detail && (
        <Modal title="Hủy lịch này?" close={() => setCancel(false)}>
          <p>Bản chụp lịch vẫn được giữ để tra cứu.</p>
          <Button
            primary
            disabled={busy}
            onClick={() =>
              action(async () => {
                await window.api.cancelSchedule(detail.id);
                setCancel(false);
              })
            }
          >
            Xác nhận hủy lịch
          </Button>
        </Modal>
      )}
    </>
  );
}
