import { Button, Modal, Search, Empty } from "./ui";

export function Categories({
  folders,
  value,
  onChange,
  includeAll = false,
  label = "Lọc theo danh mục",
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {includeAll && <option value="*">Tất cả danh mục</option>}
      <option value="">Chưa phân loại</option>
      {folders.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </select>
  );
}

export function useGroupPage(archived = false) {
  const [query, setQuery] = React.useState(""),
    [category, setCategory] = React.useState("*");
  const [term, setTerm] = React.useState(""),
    [page, setPage] = React.useState(0),
    [size, setSize] = React.useState(50);
  const [result, setResult] = React.useState(null),
    [error, setError] = React.useState(false);
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (query === term) return;
    const timer = setTimeout(() => {
      setPage(0);
      setTerm(query);
    }, 220);
    return () => clearTimeout(timer);
  }, [query, term]);
  React.useEffect(() => {
    let live = true;
    window.api
      .groupPage({ query: term, category, archived, page, size })
      .then((value) => {
        if (live) {
          setResult(value);
          setError(false);
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [term, category, archived, page, size, revision]);
  return {
    query,
    setQuery,
    category,
    setCategory: (value) => {
      setCategory(value);
      setPage(0);
    },
    setPage,
    setSize: (n) => {
      setSize(n);
      setPage(0);
    },
    result,
    error,
    refresh,
    filters: { query: term, category, archived },
    searchPending: query !== term,
  };
}

export function GroupFilters({
  view,
  folders,
  label = "Tìm tên hoặc URL nhóm",
}) {
  return (
    <div className="toolbar">
      <Search label={label} value={view.query} onChange={view.setQuery} />
      <Categories
        folders={folders}
        value={view.category}
        onChange={view.setCategory}
        includeAll
      />
      <select
        aria-label="Số nhóm mỗi trang"
        value={view.result?.size ?? 50}
        onChange={(e) => view.setSize(+e.target.value)}
      >
        <option value="50">50 nhóm/trang</option>
        <option value="100">100 nhóm/trang</option>
      </select>
    </div>
  );
}
export function GroupPager({ view }) {
  const { result, error, setPage, refresh } = view;
  if (error)
    return (
      <p role="alert">
        Không tải được danh sách nhóm.{" "}
        <Button onClick={refresh}>Thử lại</Button>
      </p>
    );
  if (!result) return <p role="status">Đang tải nhóm…</p>;
  const pages = Math.max(1, Math.ceil(result.total / result.size));
  return (
    <div className="row group-pager">
      <span>
        {result.total.toLocaleString("vi-VN")} kết quả · Trang {result.page + 1}
        /{pages}
      </span>
      <div className="actions">
        <Button
          disabled={!result.page}
          onClick={() => setPage(result.page - 1)}
        >
          Trang trước
        </Button>
        <Button
          disabled={result.page + 1 >= pages}
          onClick={() => setPage(result.page + 1)}
        >
          Trang sau
        </Button>
      </div>
    </div>
  );
}

export function GroupPicker({ folders, selected, close, confirm }) {
  const view = useGroupPage(),
    [chosen, setChosen] = React.useState(
      () => new Map(selected.map((g) => [g.id, g])),
    );
  const [showSelected, setShowSelected] = React.useState(false),
    [selectedPage, setSelectedPage] = React.useState(0);
  const picked = Array.from(chosen.values());
  function toggle(group) {
    setChosen((previous) => {
      const next = new Map(previous);
      if (next.has(group.id)) next.delete(group.id);
      else next.set(group.id, group);
      return next;
    });
  }
  const count = Math.max(1, Math.ceil(picked.length / 50)),
    index = Math.min(selectedPage, count - 1);
  const visible = showSelected
    ? picked.slice(index * 50, (index + 1) * 50)
    : (view.result?.rows ?? []);
  return (
    <Modal title="Chọn nhóm Facebook" close={close}>
      <div className="actions">
        <Button primary={!showSelected} onClick={() => setShowSelected(false)}>
          Tìm nhóm
        </Button>
        <Button
          primary={showSelected}
          onClick={() => {
            setShowSelected(true);
            setSelectedPage(0);
          }}
        >
          Đã chọn ({picked.length})
        </Button>
      </div>
      {!showSelected && <GroupFilters {...{ view, folders }} />}
      {!visible.length && (showSelected || view.result) && (
        <Empty
          title={showSelected ? "Chưa chọn nhóm" : "Không tìm thấy nhóm"}
        />
      )}
      <div className="group-picker-rows">
        {visible.map((g) => (
          <label className="listrow" key={g.id}>
            <input
              type="checkbox"
              checked={chosen.has(g.id)}
              onChange={() => toggle(g)}
            />
            <span>
              {g.label ?? g.name ?? g.id}
              {g.archived_at != null ? " · Đã lưu trữ" : ""}
              {(g.url ?? g.canonical_url) !== (g.label ?? g.name) && (
                <small>{g.url ?? g.canonical_url}</small>
              )}
            </span>
          </label>
        ))}
      </div>
      {showSelected ? (
        <div className="actions">
          <Button disabled={!index} onClick={() => setSelectedPage(index - 1)}>
            Trang trước
          </Button>
          <span>
            Trang {index + 1}/{count}
          </span>
          <Button
            disabled={index + 1 >= count}
            onClick={() => setSelectedPage(index + 1)}
          >
            Trang sau
          </Button>
        </div>
      ) : (
        <GroupPager view={view} />
      )}
      <div className="actions">
        <Button onClick={close}>Hủy</Button>
        <Button primary onClick={() => confirm(picked)}>
          Xác nhận lựa chọn ({picked.length})
        </Button>
      </div>
    </Modal>
  );
}
