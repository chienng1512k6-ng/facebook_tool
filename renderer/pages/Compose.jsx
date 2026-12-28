import {
  Intro,
  Button,
  Panel,
  Field,
  Icon,
  Empty,
  Modal,
} from "../components/ui";
import { GroupPicker } from "../components/GroupBrowser";

export function ImageUploader({ photos, media, notify }) {
  const drag = React.useRef(null);
  const order = (ids) =>
    media(
      "orderImages",
      ids,
      photos.map((p) => p.id),
    );
  function move(from, to) {
    if (to < 0 || to >= photos.length || from === to) return;
    const ids = photos.map((p) => p.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    order(ids);
  }
  return (
    <div
      className="photo-drop"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        if (files.length) media("addDroppedImages", files);
      }}
    >
      <div className="dropbox">
        <Icon name="upload" />
        <span>Kéo thả ảnh vào đây</span>
        <Button
          onClick={async () => {
            try {
              const paths = await window.api.pickImages();
              if (paths.length) await media("addImages", paths);
            } catch (err) {
              notify(err);
            }
          }}
        >
          Chọn ảnh
        </Button>
      </div>
      {photos.map((p, i) => (
        <div
          className="listrow photo"
          key={p.id}
          draggable
          onDragStart={() => (drag.current = i)}
          onDragEnd={() => (drag.current = null)}
          onDrop={(e) => {
            if (drag.current !== null) {
              e.preventDefault();
              e.stopPropagation();
              move(drag.current, i);
              drag.current = null;
            }
          }}
        >
          <img src={p.preview} alt="" />
          <strong>{p.name}</strong>
          <span className="push" />
          <Button
            aria-label={"Đưa lên " + p.name}
            disabled={!i}
            onClick={() => move(i, i - 1)}
          >
            ↑
          </Button>
          <Button
            aria-label={"Đưa xuống " + p.name}
            disabled={i === photos.length - 1}
            onClick={() => move(i, i + 1)}
          >
            ↓
          </Button>
          <Button
            icon="trash"
            aria-label={"Xóa " + p.name}
            onClick={() =>
              order(photos.filter((x) => x.id !== p.id).map((x) => x.id))
            }
          />
        </div>
      ))}
    </div>
  );
}
import { WorkDelay, validDelay } from "../components/BrowserWork";

export function Compose({
  data,
  photos,
  post,
  saveDraft,
  media,
  notify,
  go,
  start,
  busy,
  conn,
  saved,
  beginSchedule,
}) {
  const [preview, setPreview] = React.useState(false);
  const [picker, setPicker] = React.useState(false);
  const [publish, setPublish] = React.useState(false);
  const [identity, setIdentity] = React.useState(null);
  const [readingIdentity, setReadingIdentity] = React.useState(false);
  async function readIdentity() {
    setIdentity(null);
    setReadingIdentity(true);
    try { setIdentity(await window.api.publishingIdentity()); }
    catch { /* The Main confirmation will re-read the identity before queuing. */ }
    finally { setReadingIdentity(false); }
  }
  const [postDelay,setPostDelay] = React.useState(180);
  React.useEffect(()=>{
    let live=true;
    window.api.browserJobsState().then(value=>{if(live)setPostDelay(value.post_default);}).catch(()=>{});
    return ()=>{live=false;};
  },[]);
  const selected = post.groups.filter((g) => g.archived_at === null);
  const unavailable = post.groups.filter((g) => g.archived_at !== null);
  const [template, setTemplate] = React.useState(null);
  const groupIds = post.groups.map((g) => g.id);
  const apply = (t) => saveDraft({ body: t.body }).catch(notify);
  return (
    <>
      <Intro
        title="Bài viết"
        detail="Soạn nội dung và chuẩn bị bài cho từng nhóm."
      >
        <Button onClick={() => go("compose")}>Về danh sách</Button>
        <Button icon="file" onClick={() => setPreview(true)}>
          Xem trước
        </Button>
      </Intro>
      <div className="composegrid">
        <div>
          <Panel title="Nội dung đang soạn">
            <label className="field">
              Tên bài viết
              <input
                value={post.title}
                onChange={(e) =>
                  saveDraft({ title: e.target.value }).catch(notify)
                }
              />
            </label>
            <select
              aria-label="Áp dụng mẫu nội dung"
              value=""
              onChange={(e) => {
                const t = data.templates.find((x) => x.id === e.target.value);
                if (t)
                  post.body.trim() && post.body !== t.body
                    ? setTemplate(t)
                    : apply(t);
              }}
            >
              <option value="">Áp dụng mẫu nội dung…</option>
              {data.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <textarea
              aria-label="Nội dung bài viết"
              placeholder="Viết nội dung bài đăng…"
              value={post.body}
              onChange={(e) =>
                saveDraft({ body: e.target.value }).catch(notify)
              }
            />
            <div className="row muted">
              <span role="status">{saved}</span>
              <span>{Array.from(post.body).length} ký tự</span>
            </div>
          </Panel>
          <Panel title={"Hình ảnh (" + photos.length + ")"}>
            <ImageUploader {...{ photos, media, notify }} />
          </Panel>
        </div>
        <Panel
          title="Nhóm của bài viết"
          action={<span className="count">{selected.length}</span>}
        >
          {unavailable.slice(0, 6).map((g) => (
            <p key={g.id} role="status">
              {g.label} đã lưu trữ và sẽ được bỏ qua.{" "}
              <Button
                onClick={() =>
                  saveDraft({
                    groupIds: groupIds.filter((id) => id !== g.id),
                  }).catch(notify)
                }
              >
                Bỏ liên kết
              </Button>
            </p>
          ))}
          {unavailable.length > 6 && (
            <p>
              {unavailable.length} nhóm đã lưu trữ. Mở bộ chọn để xem tất cả
              liên kết.
            </p>
          )}
          <Button onClick={() => setPicker(true)}>Chọn nhóm</Button>
          {selected.slice(0, 8).map((g) => (
            <div className="listrow" key={g.id}>
              {g.label}
            </div>
          ))}
          {selected.length > 8 && <Button onClick={() => setPicker(true)}>Xem toàn bộ {selected.length} nhóm đã chọn</Button>}
          {!data.groupCount && (
            <p>
              Chưa có nhóm.{" "}
              <Button onClick={() => go("groups")}>Quản lý nhóm</Button>
            </p>
          )}
        </Panel>
      </div>
      <footer className="compose-actions actions" aria-label="Hành động bài viết">
          <p>
            “Chỉ chuẩn bị” điền bài để bạn tự đăng. “Đăng” gửi bài lên các nhóm đã chọn.
          </p>
          {conn !== "authenticated" && (
            <button className="link" onClick={() => go("settings")}>
              Kiểm tra kết nối Facebook →
            </button>
          )}
          <Button
            primary
            disabled={
              busy ||
              !post.body.trim() ||
              !selected.length ||
              conn !== "authenticated"
            }
            onClick={() => start()}
          >
            Chỉ chuẩn bị
          </Button>
          <Button disabled={busy || !post.body.trim() || !selected.length || conn !== "authenticated"}
            onClick={() => { setPublish(true); readIdentity(); }}>
            Đăng lên {selected.length} nhóm
          </Button>
          <Button icon="calendar" onClick={beginSchedule} disabled={busy || !post.body.trim()}>Lên lịch đăng</Button>
      </footer>
      {publish && (
        <Modal title={`Đăng lên ${selected.length} nhóm?`} close={() => setPublish(false)}>
          <p>Ứng dụng sẽ bấm Đăng trên Facebook cho các nhóm đã chọn, không hỏi lại từng nhóm.</p>
          <p><strong>{post.title || "Bài chưa đặt tên"}</strong> · {photos.length} ảnh · {selected.length} nhóm</p>
          <p className="bodytext">{post.body.slice(0, 220)}{post.body.length > 220 ? "…" : ""}</p>
          <p role="status">{readingIdentity ? "Đang đọc danh tính…" : identity ?
            `${identity.name || "Không đọc được tên"} · ${identity.type} · ID ${identity.id}` :
            "Chưa xác minh được Page. Hãy chuyển sang Page trong Chrome/Edge do ứng dụng mở."}</p>
          {!identity && <Button disabled={readingIdentity} onClick={readIdentity}>Đọc lại Page</Button>}
          <p>Chỉ chế độ Đăng tự động cần Page đã xác minh. Với hồ sơ cá nhân, dùng Chỉ chuẩn bị rồi tự đăng.</p>
          <WorkDelay value={postDelay} onChange={setPostDelay} />
          <p>Đăng từng nhóm. Chưa hỗ trợ “Thêm nhóm” trong một lần gửi vì chưa xác minh được giao diện và kết quả riêng từng nhóm.</p>
          <Button primary disabled={busy||readingIdentity||!validDelay(postDelay)} onClick={() => {
            setPublish(false);
            start(null, "publish", postDelay);
          }}>Bắt đầu đăng lên {selected.length} nhóm</Button>
        </Modal>
      )}
      {template && (
        <Modal
          title="Thay thế nội dung bài viết?"
          close={() => setTemplate(null)}
        >
          <p>Nội dung hiện tại sẽ được thay bằng mẫu {template.name}.</p>
          <Button
            primary
            onClick={() => {
              apply(template);
              setTemplate(null);
            }}
          >
            Thay thế nội dung
          </Button>
        </Modal>
      )}
      {saved === "Chưa lưu được thay đổi" && (
        <Button onClick={() => saveDraft({}).catch(notify)}>Thử lưu lại</Button>
      )}
      {picker && (
        <GroupPicker
          folders={data.folders}
          selected={post.groups}
          close={() => setPicker(false)}
          confirm={(rows) => {
            setPicker(false);
            saveDraft({ groupIds: rows.map((g) => g.id) }, rows).catch(notify);
          }}
        />
      )}
      {preview && (
        <Modal title="Xem trước bài viết" close={() => setPreview(false)}>
          <p className="bodytext">{post.body || "Chưa có nội dung"}</p>
          <div className="gallery">
            {photos.map((p) => (
              <img key={p.id} alt={p.name} src={p.preview} />
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
