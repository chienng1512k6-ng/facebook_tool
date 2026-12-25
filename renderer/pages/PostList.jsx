import {
  Intro,
  Panel,
  Button,
  Search,
  Empty,
  Modal,
  Badge,
} from "../components/ui";
import { localTimestamp } from "../utils/status";

export function PostList({ posts, openEditor, changeStatus, notify, data }) {
  const [query, setQuery] = React.useState(""),
    [filter, setFilter] = React.useState("draft");
  const [order, setOrder] = React.useState("new"),
    [archive, setArchive] = React.useState(null);
  const matches = posts.filter(
    (p) =>
      (filter === "all" || p.status === filter) &&
      (p.title + " " + p.body)
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  if (order === "old") matches.reverse();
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
          <table>
            <thead>
              <tr>
                <th>Bài viết</th>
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
                    <strong>{p.title.trim() || "Bài chưa đặt tên"}</strong>
                    <p className="excerpt">{p.body || "Chưa có nội dung"}</p>
                  </td>
                  <td>
                    {p.image_count} ảnh · {p.group_count} nhóm
                  </td>
                  <td>
                    <Badge>
                      {p.status === "draft" ? "Bản nháp" : "Đã lưu trữ"}
                    </Badge>
                  </td>
                  <td>
                    <small>
                      Tạo: {localTimestamp(p.created_at, data.timezone)}
                      <br />
                      Sửa: {localTimestamp(p.updated_at, data.timezone)}
                    </small>
                  </td>
                  <td>
                    {p.status === "draft" ? (
                      <>
                        <Button
                          onClick={() => openEditor(p.id)}
                          icon="pen"
                          aria-label={"Mở " + (p.title || "bài chưa đặt tên")}
                        >
                          Mở
                        </Button>
                        <Button icon="folder" onClick={() => setArchive(p)}>
                          Lưu trữ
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
                    <Button
                      icon="copy"
                      onClick={() => openEditor(p.id, window.api.duplicatePost)}
                    >
                      Nhân bản
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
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
