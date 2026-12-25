import {
  Button,
  Field,
  Intro,
  Panel,
  Search,
  Modal,
  Empty,
} from "../components/ui";
export function Groups({ data, save, notify, open, reloadLibrary }) {
  const [q, setQuery] = React.useState(""),
    [category, setCategory] = React.useState("*"),
    [dialog, setDialog] = React.useState(null),
    [form, setForm] = React.useState({});
  const [archived, setArchived] = React.useState(null);
  async function showArchived() {
    try {
      setArchived(await window.api.archivedGroups());
    } catch (err) {
      notify(err);
    }
  }
  const field = (k, v) => setForm({ ...form, [k]: v });
  const filtered = data.groups.filter(
    (g) =>
      (category === "*" || g.folder === category) &&
      (g.label + " " + g.url)
        .toLocaleLowerCase()
        .includes(q.toLocaleLowerCase()),
  );
  async function submit(e) {
    e.preventDefault();
    try {
      if (dialog === "group") {
        const url = await window.api.validateGroup(form.url);
        if (data.groups.some((g) => g.url === url && g.id !== form.id))
          throw Error("Nhóm Facebook này đã tồn tại.");
        const item = {
          ...form,
          id: form.id || crypto.randomUUID(),
          label: form.label.trim(),
          url,
          gid: url.split("/").pop(),
          enabled: form.enabled ?? true,
        };
        await save({
          groups: form.id
            ? data.groups.map((g) => (g.id === form.id ? item : g))
            : [...data.groups, item],
        });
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
          onClick={
            archived
              ? () => {
                  setArchived(null);
                  setQuery("");
                }
              : () => {
                  setQuery("");
                  showArchived();
                }
          }
        >
          {archived ? "Nhóm đang hoạt động" : "Nhóm đã lưu trữ"}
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
      {archived ? (
        <Panel title="Nhóm đã lưu trữ">
          <Search label="Tìm nhóm đã lưu trữ" value={q} onChange={setQuery} />
          {archived
            .filter((g) =>
              (g.label + " " + g.url).toLowerCase().includes(q.toLowerCase()),
            )
            .map((g) => (
              <div className="listrow" key={g.id}>
                <div>
                  <strong>{g.label}</strong>
                  <p>{g.url}</p>
                </div>
                <span className="push" />
                <Button
                  onClick={async () => {
                    try {
                      await window.api.restoreGroup(g.id);
                      await reloadLibrary();
                      await showArchived();
                    } catch (err) {
                      notify(err);
                    }
                  }}
                >
                  Khôi phục
                </Button>
              </div>
            ))}
          {!archived.length && <Empty title="Chưa có nhóm đã lưu trữ" />}
        </Panel>
      ) : (
        <Panel
          title={"Danh sách nhóm (" + data.groups.length + ")"}
          action={
            filtered.length > 0 && (
              <Button
                onClick={() => {
                  const ids = new Set(filtered.map((group) => group.id));
                  const enabled = !filtered.every((group) => group.enabled);
                  save({
                    groups: data.groups.map((group) =>
                      ids.has(group.id) ? { ...group, enabled } : group,
                    ),
                  }).catch(notify);
                }}
              >
                {filtered.every((group) => group.enabled)
                  ? "Bỏ chọn danh sách"
                  : "Chọn cả danh sách"}
              </Button>
            )
          }
        >
          <div className="toolbar">
            <Search
              label="Tìm tên hoặc URL nhóm"
              value={q}
              onChange={setQuery}
            />
            <select
              aria-label="Lọc theo danh mục"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="*">Tất cả danh mục</option>
              <option value="">Chưa phân loại</option>
              {data.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          {filtered.length ? (
            <table>
              <thead>
                <tr>
                  <th>Mặc định</th>
                  <th>Nhóm Facebook</th>
                  <th>Danh mục</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={"Chọn " + g.label}
                        checked={g.enabled}
                        onChange={() =>
                          save({
                            groups: data.groups.map((x) =>
                              x.id === g.id ? { ...x, enabled: !x.enabled } : x,
                            ),
                          }).catch(notify)
                        }
                      />
                    </td>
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
                      <Button
                        icon="pen"
                        aria-label={"Sửa " + g.label}
                        onClick={() => edit("group", g)}
                      />
                      <Button
                        icon="folder"
                        aria-label={"Lưu trữ " + g.label}
                        onClick={() => edit("archive", g)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty
              icon="users"
              title={
                data.groups.length
                  ? "Không tìm thấy nhóm"
                  : "Chưa có nhóm Facebook"
              }
            />
          )}
        </Panel>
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
                  if (dialog === "archive")
                    await save({
                      groups: data.groups.filter((g) => g.id !== form.id),
                    });
                  else
                    await save({
                      folders: data.folders.filter((f) => f.id !== form.id),
                      groups: data.groups.map((g) =>
                        g.folder === form.id ? { ...g, folder: "" } : g,
                      ),
                    });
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
