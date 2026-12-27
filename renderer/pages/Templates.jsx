import {
  Intro,
  Button,
  Icon,
  Search,
  Field,
  Modal,
  Empty,
  MoreActions,
} from "../components/ui";
import { DeleteRecords } from "../components/DeleteRecords";
export function Templates({
  removeRecords,
  data,
  save,
  notify,
  posts,
  openEditor,
  applyTemplate,
}) {
  const [q, setQuery] = React.useState(""),
    [form, setForm] = React.useState(null),
    [remove, setRemove] = React.useState(null);
  const [category, setCategory] = React.useState(""),
    [pending, setPending] = React.useState(null),
    [preview, setPreview] = React.useState(null);
  const active = posts.find((p) => p.is_current);
  const rows = data.templates.filter(
    (t) =>
      (t.name + " " + t.body + " " + t.category)
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      (!category || t.category === category),
  );
  return (
    <>
      <Intro
        title="Mẫu nội dung"
        detail="Lưu và tái sử dụng nội dung cho bài viết."
      >
        <Button
          primary
          icon="plus"
          onClick={() => setForm({ name: "", body: "", category: "" })}
        >
          Thêm mẫu
        </Button>
      </Intro>
      <div className="toolbar">
        <Search label="Tìm kiếm mẫu nội dung" value={q} onChange={setQuery} />
        <select
          aria-label="Lọc danh mục mẫu"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">Tất cả danh mục mẫu</option>
          {[...new Set(data.templates.map((t) => t.category).filter(Boolean))]
            .sort()
            .map((c) => (
              <option key={c}>{c}</option>
            ))}
        </select>
      </div>
      <div className="cards">
        {rows.map((t) => (
          <section key={t.id} className="panel template">
            <span className="tile purple">
              <Icon name="file" />
            </span>
            <h2>{t.name}</h2>
            {t.category && <small>{t.category}</small>}
            <p className="bodytext excerpt">{t.body}</p>
            <div className="actions">
              <Button
                onClick={() => openEditor(t.id, window.api.createFromTemplate)}
              >
                Tạo bài mới
              </Button>
              <MoreActions label={"Thao tác mẫu " + t.name}>
              <Button onClick={() => setPreview(t)}>Xem trước</Button>
              <Button icon="pen" onClick={() => setForm(t)}>
                Sửa
              </Button>
              <Button
                icon="trash"
                aria-label={"Xóa " + t.name}
                onClick={() => setRemove(t)}
              >Xóa mẫu</Button>
              </MoreActions>
              <button
                className="link push"
                disabled={!active}
                onClick={() =>
                  active.body.trim() && active.body !== t.body
                    ? setPending(t)
                    : applyTemplate(t).catch(notify)
                }
              >
                Áp dụng vào bản đang soạn
              </button>
            </div>
          </section>
        ))}
      </div>
      {!rows.length && <Empty title="Không có mẫu phù hợp" icon="copy" />}
      {form && (
        <Modal
          title={form.id ? "Sửa mẫu nội dung" : "Thêm mẫu nội dung"}
          close={() => setForm(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const t = { ...form, id: form.id || crypto.randomUUID() };
              try {
                await save({
                  templates: form.id
                    ? data.templates.map((x) => (x.id === form.id ? t : x))
                    : [...data.templates, t],
                });
                setForm(null);
              } catch (err) {
                notify(err);
              }
            }}
          >
            <Field label="Tên mẫu">
              <input
                required
                autoFocus
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Danh mục mẫu">
              <input
                value={form.category || ""}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              />
            </Field>
            <Field label="Nội dung mẫu">
              <textarea
                required
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
            </Field>
            <button className="btn primary">Lưu mẫu</button>
          </form>
        </Modal>
      )}
      {preview && (
        <Modal title={preview.name} close={() => setPreview(null)}>
          <p className="bodytext">{preview.body}</p>
        </Modal>
      )}
      {pending && (
        <Modal
          title="Thay thế nội dung bài viết?"
          close={() => setPending(null)}
        >
          <p>Nội dung hiện tại sẽ được thay bằng mẫu {pending.name}.</p>
          <Button
            primary
            onClick={() =>
              applyTemplate(pending)
                .then(() => setPending(null))
                .catch(notify)
            }
          >
            Thay thế nội dung
          </Button>
        </Modal>
      )}
      {remove && (
        <DeleteRecords
          title="Xóa vĩnh viễn mẫu nội dung?"
          description={
            remove.name + ". Nội dung đã sao chép vào bài được giữ nguyên."
          }
          ids={[remove.id]}
          close={() => setRemove(null)}
          remove={(ids) => removeRecords("templates", ids)}
          notify={notify}
          confirmLabel="Xóa mẫu"
        />
      )}
    </>
  );
}
