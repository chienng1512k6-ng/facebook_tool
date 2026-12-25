import { Shell } from "./layouts/Shell";
import { Home } from "./pages/Home";
import { Groups } from "./pages/Groups";
import { PostList } from "./pages/PostList";
import { Compose } from "./pages/Compose";
import { Templates } from "./pages/Templates";
import { QueuePage } from "./pages/Queue";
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
        window.api.loadSettings(),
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
      await window.api.saveSettings(model);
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
        const retry = failed.current.get(target);
        const recovered = { ...row, ...retry };
        if (retry.groupIds)
          recovered.groups = retry.groupIds.map(
            (id) =>
              row.groups.find((g) => g.id === id) || {
                ...current.current.groups.find((g) => g.id === id),
                archived_at: null,
              },
          );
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
  function saveDraft(patch) {
    const before = draft.current;
    const row = { ...before, ...patch };
    if (patch.groupIds)
      row.groups = patch.groupIds.map(
        (id) =>
          before.groups.find((g) => g.id === id) || {
            ...current.current.groups.find((g) => g.id === id),
            archived_at: null,
          },
      );
    draft.current = row;
    setPost(row);
    setSaved("Đang lưu…");
    const task = queue.current.then(async () => {
      const retry = { ...failed.current.get(row.id), ...patch };
      try {
        await window.api.savePost(row.id, retry);
        failed.current.delete(row.id);
        if (draft.current === row) setSaved("Đã lưu trên máy");
        await refreshPosts();
      } catch (err) {
        failed.current.set(row.id, retry);
        if (draft.current === row) setSaved("Chưa lưu được thay đổi");
        throw err;
      }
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
  async function start(approvedId = null) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const id = approvedId ?? post.id;
    try {
      await queue.current;
      if (failed.current.has(id))
        throw Error("Bài chưa được lưu. Hãy lưu lại trước khi chuẩn bị.");
      const result = await window.api.runPost(id, approvedId !== null);
      if (result.needsConfirmation) {
        setExcluded({ id, names: result.excluded });
        return;
      }
      setRunId(result.id);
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
  const props = {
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
      const model = await window.api.loadSettings();
      current.current = committed.current = model;
      setData(model);
    },
    applyTemplate: async (template) => {
      const id = posts.find((p) => p.is_current)?.id;
      if (!id) throw Error("Chưa có bài đang soạn. Hãy tạo bài mới từ mẫu.");
      await queue.current;
      await window.api.savePost(id, {
        ...failed.current.get(id),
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
    start,
    media,
    open: (url) => window.api.openExternal(url).catch(notify),
  };
  const Page =
    {
      home: Home,
      groups: Groups,
      compose: editing ? Compose : PostList,
      templates: Templates,
      queue: QueuePage,
      history: QueuePage,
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
      {excluded && (
        <Modal
          title="Bỏ qua nhóm không khả dụng?"
          close={() => setExcluded(null)}
        >
          <p>{excluded.names.join(", ")}</p>
          <Button
            primary
            onClick={() => {
              const id = excluded.id;
              setExcluded(null);
              start(id);
            }}
          >
            Chuẩn bị cho nhóm còn lại
          </Button>
        </Modal>
      )}
      {notice && <Toast text={notice} close={() => setNotice("")} />}
    </div>
  );
}
ReactDOM.createRoot(document.getElementById("root")).render(<App />);
