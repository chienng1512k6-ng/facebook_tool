import { Icon, Badge } from "../components/ui";
import { navigation, facebook } from "../utils/status";
export function Shell({ page, go, conn, children }) {
  const title = navigation.find((x) => x[0] === page)[1];
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <img className="logo" src="assets/facebook-tools.svg" alt="" />
          Facebook Tools
        </div>
        <nav aria-label="Điều hướng chính">
          {navigation.map(([id, label, icon], i) => (
            <React.Fragment key={id}>
              {[0, 4, 7].includes(i) && (
                <small>
                  {i === 0
                    ? "KHÔNG GIAN LÀM VIỆC"
                    : i === 4
                      ? "VẬN HÀNH"
                      : "HỆ THỐNG"}
                </small>
              )}
              <button
                aria-current={id === page ? "page" : undefined}
                onClick={() => go(id)}
              >
                <Icon name={icon} />
                {label}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <div className="local">
          <Icon name="lock" size={16} /> Không gian cục bộ
        </div>
      </aside>
      <div className="stage">
        <header>
          <span>
            <Icon name="grid" size={16} /> Không gian làm việc <em>/</em>{" "}
            <b>{title}</b>
          </span>
          <button className="connection" onClick={() => go("settings")}>
            Facebook{" "}
            <Badge tone={conn === "authenticated" ? "green" : ""}>
              {facebook[conn]}
            </Badge>
          </button>
        </header>
        <main key={page}>{children}</main>
      </div>
    </div>
  );
}
