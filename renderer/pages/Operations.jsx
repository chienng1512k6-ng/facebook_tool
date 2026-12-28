import { facebook } from "../utils/status";
import { Intro, Panel, Badge, Button, Empty, Field } from "../components/ui";
import { UpdatePanel } from "./UpdatePanel";
export function Operations({ page, data, conn, connect, save, notify, installUpdate }) {
  if (page === "schedule")
    return (
      <>
        <Intro title="Lịch đăng bài" />
        <Panel title="Chưa hỗ trợ lập lịch">
          <Empty
            icon="calendar"
            title="Lập lịch sẽ được triển khai ở Giai đoạn 6."
          />
        </Panel>
      </>
    );
  const change = (patch) =>
    save({ appearance: { ...data.appearance, ...patch } }).catch(notify);
  return (
    <>
      <Intro
        title="Cài đặt"
        detail="Quản lý kết nối và tùy chỉnh không gian làm việc."
      />
      <div className="columns">
        <Panel title="Kết nối Facebook">
          <Badge tone={conn === "authenticated" ? "green" : ""}>
            {facebook[conn]}
          </Badge>
          <dl>
            <dt>Trình duyệt</dt>
            <dd>
              {conn === "closed"
                ? "Đang đóng"
                : conn === "connecting"
                  ? "Đang mở…"
                  : conn === "unknown"
                    ? "Chưa xác định"
                    : "Đã mở"}
            </dd>
            <dt>Chế độ</dt>
            <dd>Ưu tiên Chrome, sau đó Edge</dd>
          </dl>
          <Button
            primary
            icon="link"
            disabled={conn === "connecting"}
            onClick={connect}
          >
            Mở Facebook
          </Button>
        </Panel>
        <Panel title="Lưu trữ cục bộ">
          <dl>
            <dt>Cơ sở dữ liệu</dt>
            <dd>SQLite trên máy này</dd>
            <dt>Múi giờ</dt>
            <dd>{data.timezone}</dd>
          </dl>
          <p>
            Ảnh và nội dung được lưu trên máy. Phiên đăng nhập được giữ trong hồ
            sơ trình duyệt riêng.
          </p>
        </Panel>
      </div>
      <UpdatePanel install={installUpdate} />
      <Panel title="Hiển thị">
        <div className="actions">
          <Field label="Mật độ danh sách">
            <select
              value={data.appearance.density}
              onChange={(e) => change({ density: e.target.value })}
            >
              <option value="regular">Tiêu chuẩn</option>
              <option value="compact">Thu gọn</option>
            </select>
          </Field>
          <Field label="Màu nhấn">
            <input
              type="color"
              value={data.appearance.accent}
              onChange={(e) => change({ accent: e.target.value })}
            />
          </Field>
          <label>
            <input
              type="checkbox"
              checked={data.appearance.showMembers}
              onChange={(e) => change({ showMembers: e.target.checked })}
            />{" "}
            Hiện số thành viên nếu có
          </label>
        </div>
        <p className="muted">Mật độ áp dụng cho bảng và danh sách. Màu nhấn dùng để làm nổi bật các mục được chọn.</p>
      </Panel>
    </>
  );
}
