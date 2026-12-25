import {
  Button,
  Field,
  Intro,
  Panel,
  Search,
  Modal,
  Empty,
} from "../components/ui";
import {
  Categories,
  GroupFilters,
  GroupPager,
  useGroupPage,
} from "../components/GroupBrowser";
import { GroupImport } from "../components/GroupImport";
export function Groups({ data, save, notify, open, reloadLibrary }) {
  const [dialog, setDialog] = React.useState(null),
    [form, setForm] = React.useState({});
  const [archived, setArchived] = React.useState(false),
    [selected, setSelected] = React.useState(new Set());
  const [bulkCategory, setBulkCategory] = React.useState(""),
    [busy, setBusy] = React.useState(false);
  const locked = React.useRef(false);
  const view = useGroupPage(archived),
    rows = view.result?.rows ?? [];
  const field = (k, v) => setForm((current) => ({ ...current, [k]: v }));
  async function refresh() {
    view.refresh();
    await reloadLibrary();
  }
  function toggle(id) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  async function action(task) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await task();
    } catch (err) {
      notify(err);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function batch(kind, ids, value) {
    await window.api.batchGroups({ kind, ids, value });
    await refresh();
  }
  async function submit(e) {
    e.preventDefault();
    try {
      if (dialog === "group") {
        await window.api.upsertGroup({ ...form, folder: form.folder ?? "" });
        await refresh();
      } else {
        const f = {
          ...form,
          id: form.id || crypto.randomUUID(),
          name: form.name.trim(),
          short: form.name.trim(),
        };
        await save({
          folders: form.id
            ? data.folders.map((x) => (x.id === form.id ? f : x))
            : [...data.folders, f],
        });
      }
      setDialog(null);
    } catch (err) {
      notify(err);
    }
  }
  function edit(kind, obj) {
    setForm(obj);
    setDialog(kind);
  }
  return (
    <>
      <Intro
        title="Nhóm Facebook"
        detail="Lựa chọn mặc định được sao chép vào bài mới, không thay đổi các bài đã tạo."
      >
        <Button
          onClick={() => {
            setArchived(!archived);
            setSelected(new Set());
            view.setPage(0);
            view.setQuery("");
          }}
        >
          {archived ? "Nhóm đang hoạt động" : "Nhóm đã lưu trữ"}
        </Button>
        <Button icon="upload" onClick={() => setDialog("import")}>
          Nhập nhóm Facebook
        </Button>
        <Button icon="folder" onClick={() => setDialog("categories")}>
          Danh mục
        </Button>
        <Button
          primary
          icon="plus"
          onClick={() => edit("group", { label: "", url: "", folder: "" })}
        >
          Thêm nhóm
        </Button>
      </Intro>
      <Panel
        title={
          archived
            ? "Nhóm đã lưu trữ"
            : "Danh sách nhóm (" + data.groupCount.toLocaleString("vi-VN") + ")"
        }
      >
        <GroupFilters
          view={view}
          folders={data.folders}
          label={archived ? "Tìm nhóm đã lưu trữ" : "Tìm tên hoặc URL nhóm"}
        />
        {!archived && (
          <div className="toolbar">
            <strong>Đã chọn {selected.size} nhóm để thao tác</strong>
            <Button
              disabled={busy || !rows.length || view.searchPending}
              onClick={() =>
                setSelected(
                  (previous) =>
                    new Set([...previous, ...rows.map((g) => g.id)]),
                )
              }
            >
              Chọn trang này
            </Button>
            <Button
              disabled={busy || !view.result?.total || view.searchPending}
              onClick={() =>
                action(async () =>
                  setSelected(new Set(await window.api.groupIds(view.filters))),
                )
              }
            >
              Chọn mọi kết quả đang lọc
            </Button>
            <Button
              disabled={!selected.size || busy}
              onClick={() => setSelected(new Set())}
            >
              Bỏ chọn
            </Button>
            {selected.size > 0 && (
              <>
                <Button
                  disabled={busy}
                  onClick={() => setDialog("bulkCategory")}
                >
                  Phân loại
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => setDialog("bulkArchive")}
                >
                  Lưu trữ nhóm đã chọn
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    action(() => batch("default", [...selected], true))
                  }
                >
                  Chọn làm mặc định
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    action(() => batch("default", [...selected], false))
                  }
                >
                  Bỏ mặc định
                </Button>
              </>
            )}
            <small>
              “Mọi kết quả đang lọc” gồm các trang của bộ lọc hiện tại, không
              gồm nhóm lưu trữ.
            </small>
          </div>
        )}
        {rows.length > 0 && (
          <table>
            <thead>
              <tr>
                {!archived && (
                  <>
                    <th>Thao tác lô</th>
                    <th>Mặc định</th>
                  </>
                )}
                <th>Nhóm Facebook</th>
                <th>Danh mục</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.id}>
                  {!archived && (
                    <>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={"Đánh dấu " + g.label}
                          checked={selected.has(g.id)}
                          onChange={() => toggle(g.id)}
                        />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={"Chọn " + g.label}
                          checked={g.enabled}
                          disabled={busy}
                          onChange={() =>
                            action(() => batch("default", [g.id], !g.enabled))
                          }
                        />
                      </td>
                    </>
                  )}
                  <td>
                    <strong>{g.label}</strong>
                    <button className="url" onClick={() => open(g.url)}>
                      {g.url}
                    </button>
                    {data.appearance.showMembers &&
                      g.members &&
                      g.members !== "—" && (
                        <small>{g.members} thành viên</small>
                      )}
                  </td>
                  <td>
                    {data.folders.find((f) => f.id === g.folder)?.name ||
                      "Chưa phân loại"}
                  </td>
                  <td>
                    {archived ? (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          action(async () => {
                            await window.api.restoreGroup(g.id);
                            await refresh();
                          })
                        }
                      >
                        Khôi phục
                      </Button>
                    ) : (
                      <>
                        <Button
                          icon="pen"
                          aria-label={"Sửa " + g.label}
                          onClick={() =>
                            edit("group", { ...g, folder: g.folder ?? "" })
                          }
                        />
                        <Button
                          icon="folder"
                          aria-label={"Lưu trữ " + g.label}
                          onClick={() => edit("archive", g)}
                        />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {view.result && !rows.length && (
          <Empty
            icon="users"
            title={
              archived
                ? "Chưa có nhóm đã lưu trữ"
                : data.groupCount
                  ? "Không tìm thấy nhóm"
                  : "Chưa có nhóm Facebook"
            }
          />
        )}
        <GroupPager view={view} />
      </Panel>
      {dialog === "import" && (
        <GroupImport
          close={() => setDialog(null)}
          notify={notify}
          onImported={refresh}
        />
      )}
      {dialog === "bulkCategory" && (
        <Modal title="Phân loại nhóm đã chọn" close={() => setDialog(null)}>
          <Categories
            folders={data.folders}
            value={bulkCategory}
            onChange={setBulkCategory}
            label="Danh mục mới"
          />
          <Button
            primary
            disabled={busy}
            onClick={() =>
              action(async () => {
                await batch("category", [...selected], bulkCategory);
                setDialog(null);
              })
            }
          >
            Áp dụng danh mục
          </Button>
        </Modal>
      )}
      {dialog === "bulkArchive" && (
        <Modal
          title={"Lưu trữ " + selected.size + " nhóm?"}
          close={() => setDialog(null)}
        >
          <p>
            Không xóa nhóm, bài viết hoặc lịch sử. Nếu có nhóm thuộc lịch đang
            chờ, không nhóm nào bị lưu trữ.
          </p>
          <Button
            primary
            disabled={busy}
            onClick={() =>
              action(async () => {
                await batch("archive", [...selected]);
                setSelected(new Set());
                setDialog(null);
              })
            }
          >
            Xác nhận lưu trữ
          </Button>
        </Modal>
      )}
      {dialog === "categories" && (
        <Modal title="Danh mục nhóm" close={() => setDialog(null)}>
          {data.folders.map((f) => (
            <div className="listrow" key={f.id}>
              <i className="swatch" style={{ background: f.color }} />
              <strong>{f.name}</strong>
              <span className="push" />
              <Button
                icon="pen"
                aria-label={"Sửa " + f.name}
                onClick={() => edit("category", f)}
              />
              <Button
                icon="trash"
                aria-label={"Xóa " + f.name}
                onClick={() => edit("removeCategory", f)}
              />
            </div>
          ))}
          <Button
            icon="plus"
            onClick={() => edit("category", { name: "", color: "#2563eb" })}
          >
            Thêm danh mục
          </Button>
        </Modal>
      )}
      {["group", "category"].includes(dialog) && (
        <Modal
          title={
            (form.id ? "Sửa " : "Thêm ") +
            (dialog === "group" ? "nhóm Facebook" : "danh mục")
          }
          close={() => setDialog(null)}
        >
          <form onSubmit={submit}>
            <Field label={dialog === "group" ? "Tên nhóm" : "Tên danh mục"}>
              <input
                required
                autoFocus
                value={form.label ?? form.name}
                onChange={(e) =>
                  field(dialog === "group" ? "label" : "name", e.target.value)
                }
              />
            </Field>
            {dialog === "group" ? (
              <>
                <Field label="URL nhóm Facebook">
                  <input
                    required
                    type="url"
                    value={form.url}
                    onChange={(e) => field("url", e.target.value)}
                  />
                </Field>
                <Field label="Danh mục">
                  <select
                    value={form.folder}
                    onChange={(e) => field("folder", e.target.value)}
                  >
                    <option value="">Chưa phân loại</option>
                    {data.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            ) : (
              <Field label="Màu danh mục">
                <input
                  type="color"
                  value={form.color || "#2563eb"}
                  onChange={(e) => field("color", e.target.value)}
                />
              </Field>
            )}
            <button className="btn primary">Lưu thay đổi</button>
          </form>
        </Modal>
      )}
      {["archive", "removeCategory"].includes(dialog) && (
        <Modal
          title={dialog === "archive" ? "Lưu trữ nhóm?" : "Xóa danh mục?"}
          close={() => setDialog(null)}
        >
          <p>{form.label || form.name}</p>
          <div className="actions">
            <Button onClick={() => setDialog(null)}>Hủy</Button>
            <Button
              primary
              onClick={async () => {
                try {
                  if (dialog === "archive") {
                    await batch("archive", [form.id]);
                    setSelected((previous) => {
                      const next = new Set(previous);
                      next.delete(form.id);
                      return next;
                    });
                  } else {
                    await save({
                      folders: data.folders.filter((f) => f.id !== form.id),
                    });
                    view.setCategory("*");
                    await refresh();
                  }
                  setDialog(null);
                } catch (err) {
                  notify(err);
                }
              }}
            >
              Xác nhận
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
