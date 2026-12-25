import { Intro, Panel, Icon, Button, Empty } from "../components/ui";
import { Analytics } from "./Analytics";
export function Home({ data, posts, openEditor, go, openRun, openSchedule }) {
  const active = posts.find((p) => p.is_current);
  const stats = [
    ["users", "Nhóm đang hoạt động", data.groupCount, "groups", "blue"],
    ["copy", "Mẫu nội dung", data.templates.length, "templates", "purple"],
    [
      "check",
      "Bản nháp",
      posts.filter((p) => p.status === "draft").length,
      "compose",
      "mint",
    ],
  ];
  return (
    <>
      <Intro
        title="Tổng quan"
        detail="Theo dõi không gian làm việc và tiếp tục bài đang soạn."
      />
      <div className="stats">
        {stats.map(([ic, label, n, page, color]) => (
          <button key={label} className="stat" onClick={() => go(page)}>
            <span className={"tile " + color}>
              <Icon name={ic} />
            </span>
            <span>
              {label}
              <strong>{n}</strong>
            </span>
            <Icon name="chevRight" size={15} />
          </button>
        ))}
      </div>
      <Analytics {...{ data, go, openRun, openSchedule }} />
      <section className="hero">
        <div>
          <span className="heroLabel">
            <Icon name="pen" size={15} /> BÀI ĐANG SOẠN
          </span>
          <h2>
            {active?.body ? "Tiếp tục soạn bài" : "Bắt đầu bài viết của bạn"}
          </h2>
          <p>
            {active?.body
              ? active?.body.slice(0, 120)
              : "Soạn nội dung, đính kèm ảnh và chọn nhóm Facebook."}
          </p>
          <Button
            onClick={() => (active ? openEditor(active.id) : go("compose"))}
            icon="pen"
          >
            {active?.body ? "Mở bản soạn" : "Soạn bài viết"}
          </Button>
        </div>
        <div className="paperArt" aria-hidden="true">
          <div className="paper back" />
          <div className="paper front">
            <span />
            <i />
            <i />
            <b />
            <b />
          </div>
          <div className="artPen">
            <Icon name="pen" size={26} />
          </div>
        </div>
      </section>
      <div className="columns">
        <Panel
          title="Nhóm Facebook"
          action={
            <button className="link" onClick={() => go("groups")}>
              Quản lý nhóm →
            </button>
          }
        >
          {data.groups.length ? (
            data.groups.slice(0, 4).map((g) => (
              <div className="listrow" key={g.id}>
                <span className="tile blue">
                  <Icon name="users" />
                </span>
                <div>
                  <strong>{g.label}</strong>
                  <p>
                    {data.folders.find((f) => f.id === g.folder)?.name ||
                      "Chưa phân loại"}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <Empty icon="users" title="Chưa có nhóm Facebook">
              Thêm nhóm để chọn nơi chuẩn bị bài.
            </Empty>
          )}
        </Panel>
        <Panel
          title="Thư viện mẫu"
          action={
            <button className="link" onClick={() => go("templates")}>
              Xem tất cả →
            </button>
          }
        >
          {data.templates.length ? (
            data.templates.slice(0, 3).map((t) => (
              <div className="listrow" key={t.id}>
                <span className="tile purple">
                  <Icon name="file" />
                </span>
                <div>
                  <strong>{t.name}</strong>
                  <p className="excerpt">{t.body || "Mẫu chưa có nội dung"}</p>
                </div>
              </div>
            ))
          ) : (
            <Empty icon="copy" title="Chưa có mẫu nội dung" />
          )}
        </Panel>
      </div>
    </>
  );
}
