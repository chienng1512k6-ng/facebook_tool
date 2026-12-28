import {
  Button,
  Field,
  Intro,
  Panel,
  Search,
  Modal,
  Empty,
  MoreActions,
  TableRegion,
} from "../components/ui";
import {
  Categories,
  GroupFilters,
  GroupPager,
  PageSelection,
  useGroupPage,
} from "../components/GroupBrowser";
import { DeleteRecords } from "../components/DeleteRecords";
import { ChromeGroups } from "../components/ChromeGroups";
import { GroupImport } from "../components/GroupImport";
import { PageJoinDialog } from "../components/BrowserWork";
export function Groups({
  data,
  save,
  notify,
  open,
  reloadLibrary,
  removeRecords,
}) {
  const [dialog, setDialog] = React.useState(null),
    [form, setForm] = React.useState({});
  const [archived, setArchived] = React.useState(false),
    [selected, setSelected] = React.useState(new Set());
  const [bulkCategory, setBulkCategory] = React.useState(""),
    [busy, setBusy] = React.useState(false);
  const [deletion, setDeletion] = React.useState(null);
  const [restoreNotice, setRestoreNotice] = React.useState("");
  const locked = React.useRef(false);
  const [joined, setJoined] = React.useState(false);
  const view = useGroupPage(archived, joined),
    rows = view.result?.rows ?? [];
  const field = (k, v) => setForm((current) => ({ ...current, [k]: v }));
  async function refresh() {
    view.refresh();
    await reloadLibrary();
  }
  function selectRows(rows, select) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const { id } of rows) {
        if (select) next.add(id);
        else next.delete(id);
      }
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
  function restore(ids) {
    return action(async () => {
      setRestoreNotice("");
      const count = await window.api.batchGroups({ kind: "restore", ids });
      selectRows(ids.map((id) => ({ id })), false);
      setRestoreNotice(
        `Đã khôi phục ${count}/${ids.length} nhóm.` +
        (count < ids.length ? " Các nhóm còn lại không còn ở trạng thái lưu trữ." : ""),
      );
      await refresh();
    });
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
        detail="Thêm nhóm không chọn làm đích đăng. Checkbox thao tác lô khác với lựa chọn mặc định cho bài mới."
      >
        <Button primary icon="link" onClick={() => setDialog("chrome")}>
          Lấy nhóm từ Chrome
        </Button>
        <Button icon="plus" onClick={() => edit("group", { label: "", url: "", folder: "" })}>
          Thêm nhóm
        </Button>
        <MoreActions label="Thao tác danh bạ">
        <Button
          disabled={busy}
          onClick={() => {
            setRestoreNotice("");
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
        </MoreActions>
        <Button onClick={()=>setDialog(dialog==="page-join" ? null : "page-join")}>Gia nhập nhóm bằng Page</Button>
      </Intro>
      {dialog==="page-join" && <PageJoinDialog folders={data.folders} close={()=>setDialog(null)} notify={notify}/>}
      <Panel
        title={
          archived
            ? "Nhóm đã lưu trữ"
            : "Danh sách nhóm (" + data.groupCount.toLocaleString("vi-VN") + ")"
        }
      >
        <div className="actions segmented">
          <Button
            aria-pressed={!joined}
            disabled={busy}
            onClick={() => {
              setJoined(false);
              setSelected(new Set());
              view.setPage(0);
            }}
          >
            Tất cả nhóm
          </Button>
          <Button
            aria-pressed={joined}
            disabled={busy}
            onClick={() => {
              setJoined(true);
              setSelected(new Set());
              view.setPage(0);
            }}
          >
            Nhóm tham gia
          </Button>
        </div>
        {joined && (
          <p>
            Nhóm quan sát từ nguồn do người dùng xác nhận. Không xác minh Page
            ID hoặc tình trạng thành viên.
          </p>
        )}
        <GroupFilters
          view={view}
          folders={data.folders}
          label={archived ? "Tìm nhóm đã lưu trữ" : "Tìm tên hoặc URL nhóm"}
        />

        {
          <div className="toolbar selection-bar">
            {selected.size > 0 && <>
              <strong>Đã chọn {selected.size.toLocaleString("vi-VN")} nhóm để thao tác</strong>
              <small>{rows.filter((g) => selected.has(g.id)).length.toLocaleString("vi-VN")} trên trang này</small>
            </>}
            <PageSelection rows={rows} has={(id) => selected.has(id)} change={selectRows} disabled={busy} />
            <Button
              disabled={busy || !view.result?.total}
              onClick={() =>
                action(async () => {
                  const ids = await window.api.groupIds(view.filters);
                  selectRows(ids.map((id) => ({ id })), true);
                })
              }
            >
              Chọn toàn bộ kết quả đang lọc ({(view.result?.total ?? 0).toLocaleString("vi-VN")})
            </Button>
            {selected.size > 0 && <Button
              disabled={!selected.size || busy}
              onClick={() => setSelected(new Set())}
            >
              Bỏ chọn tất cả (mọi trang)
            </Button>}
            {archived && selected.size > 0 && (
              <Button disabled={busy || !selected.size} onClick={() => restore([...selected])}>
                Khôi phục nhóm đã chọn ({selected.size})
              </Button>
            )}
            {selected.size > 0 && <MoreActions label="Thao tác nhóm đã chọn">
              <Button icon="trash" disabled={busy}
                onClick={() => setDeletion({ kind: "groups", ids: [...selected] })}>
                Xóa vĩnh viễn nhóm đã chọn
              </Button>
            </MoreActions>}
            {!archived && selected.size > 0 && (
              <>
                <Button
                  disabled={busy}
                  onClick={() => setDialog("bulkCategory")}
                >
                  Phân loại
                </Button>
                <Button
                  primary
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
            {selected.size > 0 && <small className="toolbar-note">
              “Toàn bộ kết quả đang lọc” gồm các trang trong chế độ hiện tại. Đổi bộ lọc không bỏ chọn nhóm.
            </small>}
          </div>
        }
        {restoreNotice && <p role="status">{restoreNotice}</p>}
        {rows.length > 0 && (
          <TableRegion label="Danh sách nhóm">
          <table>
            <thead>
              <tr>
                <th>Thao tác lô</th>
                {!archived && <th title="Chỉ sao chép lựa chọn này vào bài mới">Dùng cho bài mới</th>}
                <th className="record-column">Nhóm Facebook</th>
                <th>Danh mục</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Đánh dấu " + g.label}
                      checked={selected.has(g.id)}
                      disabled={busy}
                      onChange={() => selectRows([g], !selected.has(g.id))}
                    />
                  </td>
                  {!archived && (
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
                  )}
                  <td>
                    <strong>{g.label}</strong>
                    {joined && g.confirmed_source && (
                      <small>
                        Nguồn xác nhận gần nhất: {g.confirmed_source}
                      </small>
                    )}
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
                        onClick={() => restore([g.id])}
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
                    <MoreActions label={"Thao tác nhóm " + g.label}>
                    <Button
                      icon="trash"
                      aria-label={"Xóa vĩnh viễn nhóm " + g.label}
                      onClick={() =>
                        setDeletion({ kind: "groups", ids: [g.id] })
                      }
                    >Xóa vĩnh viễn</Button>
                    </MoreActions>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </TableRegion>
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
      {dialog === "chrome" && (
        <ChromeGroups
          close={() => setDialog(null)}
          notify={notify}
          onDone={async () => {
            setJoined(true);
            setArchived(false);
            setSelected(new Set());
            view.setPage(0);
            await refresh();
          }}
        />
      )}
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
                onClick={() =>
                  setDeletion({
                    kind: "categories",
                    ids: [f.id],
                    label: f.name,
                  })
                }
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
      {deletion && (
        <DeleteRecords
          title={
            deletion.kind === "groups"
              ? "Xóa vĩnh viễn nhóm?"
              : "Xóa vĩnh viễn danh mục?"
          }
          description={
            deletion.kind === "groups"
              ? "Chỉ xóa khỏi danh bạ ứng dụng, không rời nhóm trên Facebook. Lịch sử vẫn còn, nhưng không thể thử lại cho nhóm đã xóa."
              : deletion.label +
                ". Các nhóm trong danh mục sẽ chuyển về chưa phân loại."
          }
          ids={deletion.ids}
          close={() => setDeletion(null)}
          remove={(ids) => removeRecords(deletion.kind, ids)}
          notify={notify}
          onDone={(rows) => {
            setSelected((previous) => {
              const next = new Set(previous);
              for (const row of rows)
                if (row.status !== "blocked") next.delete(row.id);
              return next;
            });
            if (deletion.kind === "categories") view.setCategory("*");
            view.refresh();
          }}
        />
      )}
      {dialog === "archive" && (
        <Modal title="Lưu trữ nhóm?" close={() => setDialog(null)}>
          <p>{form.label || form.name}</p>
          <div className="actions">
            <Button onClick={() => setDialog(null)}>Hủy</Button>
            <Button
              primary
              disabled={busy}
              onClick={() =>
                action(async () => {
                  await batch("archive", [form.id]);
                  selectRows([form], false);
                  setDialog(null);
                })
              }
            >
              Xác nhận
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
