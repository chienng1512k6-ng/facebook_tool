import { Shell } from "./layouts/Shell";
import { Home } from "./pages/Home";
import { Groups } from "./pages/Groups";
import { PostList } from "./pages/PostList";
import { Compose } from "./pages/Compose";
import { Templates } from "./pages/Templates";
import { QueuePage } from "./pages/Queue";
import { Schedules, ScheduleForm } from "./pages/Schedules";
import { Operations } from "./pages/Operations";
import { Empty, Toast, Button, Modal } from "./components/ui";
import { errorText } from "./utils/status";

function App() {
  const [page, go] = React.useState("home"),
    [data, setData] = React.useState(null),
    [photos, setPhotos] = React.useState([]);
  const [conn, setConn] = React.useState("unknown"),
    [notice, setNotice] = React.useState(""),
    [loadError, setLoadError] = React.useState("");
  const [scheduleId, setScheduleId] = React.useState(null),
    [scheduleDraft, setScheduleDraft] = React.useState(null);
  const [info, setInfo] = React.useState("");
  const [excluded, setExcluded] = React.useState(null);
  const [runId, setRunId] = React.useState(null),
    [busy, setBusy] = React.useState(false),
    [saved, setSaved] = React.useState("Đã lưu trên máy");
  const [posts, setPosts] = React.useState([]),
    [post, setPost] = React.useState(null);
  const opening = React.useRef(false);
  const [editing, setEditing] = React.useState(false),
    [postLoading, setPostLoading] = React.useState(false);
  const draft = React.useRef(null),
    version = React.useRef(0),
    failed = React.useRef(new Map());
  const current = React.useRef(null),
    committed = React.useRef(null),
    queue = React.useRef(Promise.resolve()),
    running = React.useRef(false);
  const notify = (err) =>
    setNotice(errorText(err, "Không thể hoàn tất thao tác. Vui lòng thử lại."));
  async function load() {
    setLoadError("");
    try {
      const [model, rows] = await Promise.all([
        window.api.loadLibrary(),
        window.api.listPosts(),
      ]);
      current.current = committed.current = model;
      setData(model);
      setPosts(rows);
    } catch (err) {
      setLoadError(errorText(err, "Không đọc được dữ liệu cục bộ."));
    }
  }
  React.useEffect(() => {
    load();
    let revision = 0;
    const refresh = async () => {
      const ticket = ++revision;
      try {
        const state = await window.api.browserState();
        if (revision === ticket) setConn(state);
      } catch {
        if (revision === ticket) setConn("unknown");
      }
    };
    const scheduleNotice = (event) => {
      if (!event) return;
      if (event.type === "missed")
        setInfo(event.count + " lịch bị lỡ. Mở Lịch đăng bài để xử lý.");
      if (event.type === "dispatched")
        setInfo("Lịch đến hạn đã được chuyển vào hàng đợi.");
      if (event.type === "blocked") setNotice(event.message);
      if (event.type === "error")
        setNotice(
          "Không kiểm tra được lịch đến hạn. Ứng dụng sẽ thử kiểm tra lại.",
        );
    };
    const offSchedule = window.api.onScheduleChanged(scheduleNotice);
    window.api
      .scheduleStartupNotice()
      .then(scheduleNotice)
      .catch(() => {});
    const offNotice = window.api.onWorkspaceNotice((event) => {
      const messages = {
        paused:
          "Lượt tạm dừng. Kiểm tra đăng nhập hoặc xác minh Facebook nếu cần.",
        completed: "Lượt đã kết thúc. Xem kết quả từng nhóm trong Lịch sử.",
        partial_failed: "Lượt có nhóm gặp lỗi hoặc bị hủy.",
        failed: "Không xử lý được lượt. Kiểm tra chi tiết trong Lịch sử.",
        interrupted: "Lượt bị gián đoạn. Hãy kiểm tra trước khi thử lại.",
      };
      if (messages[event.status]) setInfo(messages[event.status]);
    });
    const off = window.api.onBrowserState((s) => {
      revision++;
      setConn(s);
    });
    refresh();
    const timer = setInterval(refresh, 2500);
    const block = (e) => e.preventDefault();
    window.addEventListener("drop", block);
    window.addEventListener("dragover", block);
    return () => {
      revision++;
      clearInterval(timer);
      off();
      offSchedule();
      offNotice();
      window.removeEventListener("drop", block);
      window.removeEventListener("dragover", block);
    };
  }, []);
  function save(patch) {
    const next = { ...current.current, ...patch };
    current.current = next;
    setData(next);
    setSaved("Đang lưu…");
    const task = queue.current.then(async () => {
      const model = { ...committed.current, caption: next.caption, ...patch };
      await window.api.saveLibrary(model);
      committed.current = model;
      if (current.current === next) {
        current.current = model;
        setData(model);
        setSaved("Đã lưu trên máy");
      }
    });
    queue.current = task.catch(() => {
      if (current.current === next) {
        if (!Object.hasOwn(patch, "caption")) {
          current.current = committed.current;
          setData(committed.current);
        }
        setSaved("Chưa lưu được thay đổi");
      }
    });
    return task;
  }
  const refreshPosts = async () => setPosts(await window.api.listPosts());
  function navigate(destination) {
    version.current++;
    setEditing(false);
    setPostLoading(false);
    go(destination);
  }
  async function openEditor(id, operation = window.api.openPost) {
    if (opening.current) return;
    opening.current = true;
    const token = ++version.current;
    setPostLoading(true);
    try {
      await queue.current;
      if (token !== version.current) return;
      const target = await operation(id);
      const [row, images] = await Promise.all([
        window.api.getPost(target),
        window.api.listImages(target),
      ]);
      await refreshPosts();
      if (token !== version.current) return;
      draft.current = row;
      setPost(row);
      setPhotos(images);
      setEditing(true);
      go("compose");
      setSaved(
        failed.current.has(target)
          ? "Chưa lưu được thay đổi"
          : "Đã lưu trên máy",
      );
      if (failed.current.has(target)) {
        const { patch: retry, groups } = failed.current.get(target);
        const recovered = { ...row, ...retry };
        if (retry.groupIds) {
          const byId = new Map([...groups, ...row.groups].map((group) => [group.id, group]));
          recovered.groups = retry.groupIds.map(
            (id) => byId.get(id) || { id, label: id },
          );
        }
        draft.current = recovered;
        setPost(recovered);
      }
    } catch (err) {
      notify(err);
    } finally {
      opening.current = false;
      if (token === version.current) setPostLoading(false);
    }
  }
  function saveDraft(patch, selectedRows = []) {
    const before = draft.current;
    const row = { ...before, ...patch };
    if (patch.groupIds) {
      const byId = new Map([...before.groups, ...selectedRows].map((group) => [group.id, group]));
      row.groups = patch.groupIds.map(
        (id) => byId.get(id) || { id, label: id },
      );
    }
    draft.current = row;
    setPost(row);
    setSaved("Đang lưu…");
    const task = queue.current.then(async () => {
      const retry = { ...failed.current.get(row.id)?.patch, ...patch };
      let persisted;
      try {
        persisted = await window.api.savePost(row.id, retry);
      } catch (err) {
        failed.current.set(row.id, { patch: retry, groups: row.groups });
        if (draft.current === row) setSaved("Chưa lưu được thay đổi");
        throw err;
      }
      if (draft.current === row) {
        draft.current = persisted;
        setPost(persisted);
        setSaved("Đã lưu trên máy");
      }
      failed.current.delete(row.id);
      await refreshPosts().catch(notify);
    });
    queue.current = task.catch(() => {});
    return task;
  }
  async function changeStatus(id, status) {
    await queue.current;
    if (failed.current.has(id))
      throw Error("Hãy lưu lại thay đổi của bài trước.");
    await window.api.changePostStatus(id, status);
    await refreshPosts();
    navigate("compose");
  }
  async function connect() {
    setConn("connecting");
    try {
      setConn(await window.api.startLogin());
    } catch (err) {
      notify(err);
      setConn(await window.api.browserState().catch(() => "unknown"));
    }
  }
  async function media(method, ...args) {
    const id = post.id,
      token = version.current;
    try {
      const images = await window.api[method](id, ...args);
      if (version.current === token) setPhotos(images);
      await refreshPosts();
    } catch (err) {
      notify(err);
    }
  }
  async function start(approvedId = null, mode = "prepare", delay) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const id = approvedId ?? post.id;
    try {
      await queue.current;
      if (failed.current.has(id))
        throw Error("Bài chưa được lưu. Hãy lưu lại trước khi chuẩn bị.");
      const result = await window.api.runPost(id, approvedId !== null, mode, delay);
      if (result.modeConflict) {
        setRunId(result.id);
        go("queue");
        notify(Error("Bài đã có lượt khác chế độ đang chờ hoặc đang chạy. Không đổi chế độ của lượt cũ; hãy kết thúc hoặc hủy lượt đó trước."));
        return;
      }
      if (result.needsConfirmation) {
        setExcluded({ id, names: result.excluded, mode, delay, count: result.eligibleCount });
        return;
      }
      setRunId(result.id);
      if (!result.existing) setInfo("Đã tạo lượt trong hàng đợi.");
      go("queue");
      if (result.existing)
        notify(Error("Đã mở lượt hiện có, không tạo lượt trùng."));
      else if (result.excluded.length)
        notify(
          Error("Đã bỏ qua nhóm không khả dụng: " + result.excluded.join(", ")),
        );
    } catch (err) {
      notify(err);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function beginSchedule() {
    const id = post.id;
    try {
      await queue.current;
      if (failed.current.has(id))
        throw Error("Hãy lưu bài trước khi tạo lịch.");
      const [savedPost, images] = await Promise.all([
        window.api.getPost(id),
        window.api.listImages(id),
      ]);
      if (!savedPost.body.trim())
        throw Error("Bài cần có nội dung trước khi tạo lịch.");
      setScheduleDraft({ post: savedPost, photos: images });
    } catch (err) {
      notify(err);
    }
  }
  function openSchedule(id) {
    setScheduleId(id);
    go("schedule");
  }
  function openRun(id) {
    setRunId(id);
    go("queue");
  }
  async function removeRecords(kind, ids) {
    await queue.current;
    const result = await window.api.deleteRecords(kind, ids);
    if (kind === "posts") {
      for (const row of result)
        if (row.status === "deleted") failed.current.delete(row.id);
      await refreshPosts().catch(notify);
    } else if (kind !== "schedules") {
      try {
        const model = await window.api.loadLibrary();
        current.current = committed.current = model;
        setData(model);
      } catch (err) {
        notify(err);
      }
    }
    return result;
  }
  const props = {
    removeRecords,
    scheduleId,
    setScheduleId,
    openSchedule,
    openRun,
    beginSchedule,
    page,
    go: navigate,
    data,
    posts,
    post,
    openEditor,
    changeStatus,
    saveDraft,
    refreshPosts,
    reloadLibrary: async () => {
      await queue.current;
      const model = await window.api.loadLibrary();
      current.current = committed.current = model;
      setData(model);
    },
    applyTemplate: async (template) => {
      const id = posts.find((p) => p.is_current)?.id;
      if (!id) throw Error("Chưa có bài đang soạn. Hãy tạo bài mới từ mẫu.");
      await queue.current;
      await window.api.savePost(id, {
        ...failed.current.get(id)?.patch,
        body: template.body,
      });
      failed.current.delete(id);
      await openEditor(id);
    },
    photos,
    conn,
    runId,
    setRunId,
    busy,
    saved,
    notify,
    save,
    connect,
    installUpdate: async () => {
      await queue.current;
      if (failed.current.size)
        throw Error("Hãy lưu lại các thay đổi chưa lưu trước khi cập nhật.");
      return window.api.installUpdate();
    },
    start,
    media,
    open: (url) => window.api.openGroup(url).catch(notify),
  };
  const Page =
    {
      home: Home,
      groups: Groups,
      compose: editing ? Compose : PostList,
      templates: Templates,
      queue: QueuePage,
      history: QueuePage,
      schedule: Schedules,
    }[page] || Operations;
  return (
    <div
      data-density={data?.appearance.density}
      style={{ "--chosen": data?.appearance.accent }}
    >
      <Shell {...props}>
        {loadError ? (
          <>
            <Empty title="Không thể tải không gian làm việc">{loadError}</Empty>
            <Button onClick={load}>Thử lại</Button>
          </>
        ) : data ? (
          postLoading ? (
            <p role="status">Đang tải bài viết…</p>
          ) : (
            <Page
              key={editing && page === "compose" ? post.id : page}
              {...props}
            />
          )
        ) : (
          <p role="status">Đang tải dữ liệu…</p>
        )}
      </Shell>
      {scheduleDraft && (
        <ScheduleForm
          {...scheduleDraft}
          data={data}
          notify={notify}
          close={() => setScheduleDraft(null)}
          onSaved={(id) => {
            setScheduleDraft(null);
            openSchedule(id);
            setInfo("Đã lưu lịch.");
          }}
        />
      )}
      {info && (
        <div className="toast toast-info" role="status">
          {info}
          <Button
            aria-label="Đóng trạng thái"
            icon="x"
            onClick={() => setInfo("")}
          />
        </div>
      )}
      {excluded && (
        <Modal
          title="Bỏ qua nhóm không khả dụng?"
          close={() => setExcluded(null)}
        >
          <p>{excluded.names.join(", ")}</p>
          <Button
            primary
            onClick={() => {
              const { id, mode, delay } = excluded;
              setExcluded(null);
              start(id, mode, delay);
            }}
          >
            {excluded.mode === "publish" ? `Đăng lên ${excluded.count} nhóm còn lại` : "Chuẩn bị cho nhóm còn lại"}
          </Button>
        </Modal>
      )}
      {notice && <Toast text={notice} close={() => setNotice("")} />}
    </div>
  );
}
ReactDOM.createRoot(document.getElementById("root")).render(<App />);
