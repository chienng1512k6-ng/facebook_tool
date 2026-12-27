import {
  Intro,
  Panel,
  Button,
  Search,
  Empty,
  Modal,
  Badge,
  Icon,
  MoreActions,
  TableRegion,
} from "../components/ui";
import { DeleteRecords, useRecordSelection } from "../components/DeleteRecords";
import { localTimestamp } from "../utils/status";

function Thumbnail({ id }) {
  const ref = React.useRef(null);
  const [src, setSrc] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      window.api.postThumbnail(id).then((value) => { if (live) setSrc(value); }).catch(() => {});
    });
    observer.observe(ref.current);
    return () => { live = false; observer.disconnect(); };
  }, [id]);
  return <span className="post-thumbnail" ref={ref} aria-hidden="true">
    {src ? <img src={src} alt="" /> : <Icon name="file" size={16} />}
  </span>;
}

export function PostList({
  posts,
  openEditor,
  changeStatus,
  notify,
  data,
  removeRecords,
}) {
  const [query, setQuery] = React.useState(""),
    [filter, setFilter] = React.useState("draft");
  const [order, setOrder] = React.useState("new"),
    [archive, setArchive] = React.useState(null);
  const selection = useRecordSelection();
  const [deletion, setDeletion] = React.useState(null);
  const matches = posts.filter(
    (p) =>
      (filter === "all" || p.status === filter) &&
      (p.title + " " + p.body)
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  if (order === "old") matches.reverse();
  const checked = matches.filter(({ id }) => selection.selected.has(id)).length;
  return (
    <>
      <Intro
        title="Bài viết"
        detail="Quản lý bản nháp, hình ảnh và nhóm của từng bài."
      >
        <Button
          primary
          icon="plus"
          onClick={() => openEditor(undefined, window.api.createPost)}
        >
          Tạo bài viết
        </Button>
      </Intro>
      <Panel title="Danh sách bài viết">
        {selection.selected.size > 0 && <div className="actions selection-bar">
          <strong>Đã chọn {selection.selected.size} bài</strong>
          <Button disabled={!selection.selected.size} onClick={selection.clear}>
            Bỏ chọn bài
          </Button>
          <Button
            icon="trash"
            disabled={!selection.selected.size}
            onClick={() => setDeletion([...selection.selected])}
          >
            Xóa vĩnh viễn bài đã chọn
          </Button>
        </div>}
        <div className="toolbar">
          <Search
            label="Tìm tên hoặc nội dung bài"
            value={query}
            onChange={setQuery}
          />
          <select
            aria-label="Trạng thái bài"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="draft">Bản nháp</option>
            <option value="archived">Đã lưu trữ</option>
            <option value="all">Tất cả</option>
          </select>
          <select
            aria-label="Sắp xếp bài"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
          >
            <option value="new">Cập nhật mới nhất</option>
            <option value="old">Cập nhật cũ nhất</option>
          </select>
        </div>
        {!matches.length ? (
          <Empty title="Không có bài viết phù hợp" icon="file" />
        ) : (
          <TableRegion label="Danh sách bài viết">
          <table>
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Chọn các bài đang hiển thị"
                  checked={checked === matches.length}
                  ref={(node) => { if (node) node.indeterminate = checked > 0 && checked < matches.length; }}
                  onChange={(e) => selection.setMany(matches.map(({ id }) => id), e.target.checked)} /></th>
                <th className="record-column">Bài viết</th>
                <th>Ảnh / nhóm</th>
                <th>Trạng thái</th>
                <th>Thời gian</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((p) => (
                <tr key={p.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Chọn bài " + (p.title || "chưa đặt tên")}
                      checked={selection.selected.has(p.id)}
                      onChange={() => selection.toggle(p.id)}
                    />
                  </td>
                  <td><div className="post-caption">
                    {!!p.image_count && <Thumbnail key={p.updated_at} id={p.id} />}
                    <div>
                    <strong>{p.title.trim() || "Bài chưa đặt tên"}</strong>
                    <p className="excerpt">{p.body || "Chưa có nội dung"}</p>
                    </div></div></td>
                  <td>
                    {p.image_count} ảnh · {p.group_count} nhóm
                  </td>
                  <td>
                    <Badge>
                      {p.status === "draft" ? "Bản nháp" : "Đã lưu trữ"}
                    </Badge>
                  </td>
                  <td>
                    <small title={`Tạo: ${localTimestamp(p.created_at, data.timezone)}\nCập nhật: ${localTimestamp(p.updated_at, data.timezone)}`}>
                      {localTimestamp(p.updated_at, data.timezone)}
                    </small>
                  </td>
                  <td><div className="row-actions">
                    {p.status === "draft" ? (
                      <>
                        <Button
                          onClick={() => openEditor(p.id)}
                          icon="pen"
                          aria-label={"Mở " + (p.title || "bài chưa đặt tên")}
                        >
                          Mở
                        </Button>
                      </>
                    ) : (
                      <Button
                        onClick={() =>
                          changeStatus(p.id, "draft").catch(notify)
                        }
                      >
                        Khôi phục
                      </Button>
                    )}
                    <MoreActions label={"Thao tác bài " + (p.title || "chưa đặt tên")}>
                    {p.status === "draft" && <Button icon="folder" onClick={() => setArchive(p)}>Lưu trữ</Button>}
                    <Button
                      icon="copy"
                      onClick={() => openEditor(p.id, window.api.duplicatePost)}
                    >
                      Nhân bản
                    </Button>
                    <Button
                      icon="trash"
                      aria-label={
                        "Xóa vĩnh viễn bài " + (p.title || "chưa đặt tên")
                      }
                      onClick={() => setDeletion([p.id])}
                    >Xóa vĩnh viễn</Button>
                    </MoreActions>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
          </TableRegion>
        )}
      </Panel>
      {deletion && (
        <DeleteRecords
          title="Xóa vĩnh viễn bài viết?"
          description="Có thể xóa bài khi các lượt đã kết thúc và không còn lịch chờ hoặc bị lỡ. Lịch sử, kết quả và tệp ảnh vẫn được giữ."
          ids={deletion}
          close={() => setDeletion(null)}
          remove={(ids) => removeRecords("posts", ids)}
          notify={notify}
          onDone={selection.clearDeleted}
        />
      )}
      {archive && (
        <Modal title="Lưu trữ bài viết?" close={() => setArchive(null)}>
          <p>Ảnh, nhóm và lịch liên quan vẫn được giữ.</p>
          <Button
            primary
            onClick={() =>
              changeStatus(archive.id, "archived")
                .then(() => setArchive(null))
                .catch(notify)
            }
          >
            Xác nhận lưu trữ
          </Button>
        </Modal>
      )}
    </>
  );
}
