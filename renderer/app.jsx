/* app.jsx — Multi-Post desktop app (dark). Design recreation (claude.ai/design)
   wired to the real Electron backend: settings persistence, Facebook login via
   Playwright, photo picker, and the multi-group fill run with live progress. */
const { BrushMark, Wordmark, Ic, ComposePane, GroupsPane, RunDrawer } = window;
const {
  useTweaks,
  TweaksPanel,
  TweakSection,
  TweakRadio,
  TweakColor,
  TweakToggle,
} = window;

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/ {
  accent: "#3a9be8",
  density: "regular",
  showMembers: true,
}; /*EDITMODE-END*/

const DEFAULT_FOLDERS = [
  { id: "birds", name: "Bird photography", short: "Birds", color: "#3a9be8" },
  {
    id: "wildlife",
    name: "Italian wildlife",
    short: "Wildlife",
    color: "#4fae84",
  },
  { id: "landscape", name: "Landscapes", short: "Landscape", color: "#d7a24c" },
  { id: "macro", name: "Macro & detail", short: "Macro", color: "#9a7ee0" },
];
const DEFAULT_TEMPLATES = [
  {
    name: "Bird ID + gear",
    body: "{species}.\n\nCanon 1 DX II\nCanon EF 600mm f/4,0 L IS II USM",
  },
  {
    name: "Location + date",
    body: "{species} — {location}, {month}.\n\nShot handheld at first light.",
  },
  { name: "Minimal", body: "{species}." },
];
const DUOS = [
  ["#1d4e6b", "#3b8fb8"],
  ["#3a2f5c", "#7d5fc4"],
  ["#5c3a2a", "#c08a52"],
  ["#234b3a", "#4fae84"],
  ["#4a2f3a", "#c46f93"],
  ["#2a3b5c", "#5f86c4"],
];

let _gc = 0;
const normGroups = (arr) =>
  (Array.isArray(arr) ? arr : []).map((g, i) => {
    const url = g.url || "";
    const m = url.match(/groups\/([\w.]+)/);
    return {
      id: g.id || "g" + ++_gc,
      label: g.label || "Facebook group",
      url,
      gid: g.gid || (m ? m[1] : "—"),
      folder: g.folder || DEFAULT_FOLDERS[0].id,
      members: g.members || "—",
      duo: g.duo || DUOS[i % DUOS.length],
      enabled: g.enabled !== false,
    };
  });

function ConnPill({ state, onConnect }) {
  if (state === "authenticated") return <span className="conn on">Đã đăng nhập Facebook</span>;
  if (["login_required", "verification", "unknown"].includes(state))
    return <span className="conn busy">{state === "verification" ? "Facebook yêu cầu xác minh" : "Trình duyệt đang mở · Chưa xác nhận đăng nhập"}</span>;
  if (state === "connecting")
    return (
      <div className="conn busy">
        <span className="spin">
          <Ic.refresh size={14} />
        </span>{" "}
        Đang mở trình duyệt…
      </div>
    );
  return (
    <button className="conn off" onClick={onConnect}>
      <span className="cdot" /> Mở Facebook
    </button>
  );
}

function App() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
  const dense = t.density === "compact";

  const [caption, setCaption] = React.useState("");
  const [photos, setPhotos] = React.useState([]);
  const [groups, setGroups] = React.useState([]);
  const [folders, setFolders] = React.useState(DEFAULT_FOLDERS);
  const [templates, setTemplates] = React.useState(DEFAULT_TEMPLATES);
  const [sel, setSel] = React.useState(new Set());
  const [conn, setConn] = React.useState("closed");
  const [run, setRun] = React.useState({
    open: false,
    items: [],
    done: 0,
    total: 0,
  });
  const [loaded, setLoaded] = React.useState(false);

  const [notice, setNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const active = React.useRef(false);

  // ── load settings + subscribe to run progress ────────────────────────────
  React.useEffect(() => {
    window.api.loadSettings().then((s) => {
      setCaption(s.caption || "");
      if (Array.isArray(s.folders) && s.folders.length) setFolders(s.folders);
      if (Array.isArray(s.templates)) setTemplates(s.templates);
      const g = normGroups(s.groups);
      setGroups(g);
      setSel(new Set(g.filter((x) => x.enabled).map((x) => x.id)));
      setLoaded(true);
    }).catch(() => setNotice("Không đọc được cấu hình. Tự lưu đã tắt; bản gốc được giữ nguyên."));
    const stopProgress = window.api.onProgress(handleLine);
    let revision = 0;
    const stopState = window.api.onBrowserState(state => { revision++; setConn(state); });
    const refresh = async () => {
      const before = ++revision;
      try {
        const state = await window.api.browserState();
        if (revision === before) setConn(state);
      } catch { if (revision === before) setConn("unknown"); }
    };
    refresh();
    const timer = setInterval(refresh, 2500);
    return () => { revision++; clearInterval(timer); stopProgress(); stopState(); };
  }, []);

  // ── persist caption + groups (enabled mirrors selection) ──────────────────
  React.useEffect(() => {
    if (!loaded) return;
    const out = groups.map((g) => ({
      id: g.id,
      label: g.label,
      url: g.url,
      gid: g.gid,
      folder: g.folder,
      members: g.members,
      duo: g.duo,
      enabled: sel.has(g.id),
    }));
    window.api.saveSettings({ caption, groups: out, folders, templates }).catch(() => setNotice("Không lưu được cấu hình. Kiểm tra tệp và bản sao .bak."));
  }, [caption, groups, sel, folders, templates, loaded]);

  const handleLine = React.useCallback(({ index, state, reason }) => {
    const reasons = { invalid_group: "URL nhóm sai hoặc trùng", session_unavailable: "Không có phiên Facebook khả dụng", fill_failed: "Không điền được bài. Kiểm tra tab Facebook." };
    setRun(prev => {
      const items = prev.items.map((item, i) => i === index ? { ...item, state, t: reasons[reason] || "" } : item);
      return { ...prev, items, done: items.filter(item => item.state === "ready").length };
    });
  }, []);

  // ── photos: real file picker + OS drag-and-drop; thumbnails + dims ────────
  const addPhotoPaths = (paths) => {
    setPhotos((prev) => {
      const have = new Set(prev.map((p) => p.path));
      const fresh = paths
        .filter((f) => !have.has(f))
        .map((path, k) => ({
          id: "p" + Date.now() + "_" + k,
          path,
          name: String(path).split(/[\\/]/).pop(),
          dims: "",
          duo: DUOS[(prev.length + k) % DUOS.length],
        }));
      fresh.forEach((p) => {
        const img = new Image();
        img.onload = () =>
          setPhotos((cur) =>
            cur.map((x) =>
              x.id === p.id
                ? { ...x, dims: `${img.naturalWidth}×${img.naturalHeight}` }
                : x,
            ),
          );
        img.src =
          "file://" +
          String(p.path)
            .replace(/\\/g, "/")
            .split("/")
            .map(encodeURIComponent)
            .join("/");
      });
      return [...prev, ...fresh];
    });
  };
  const addPhotos = async () => {
    const files = await window.api.pickImages();
    addPhotoPaths(files);
  };

  // ── stop the OS dropping a file from navigating the whole window ──────────
  React.useEffect(() => {
    const block = (e) => {
      e.preventDefault();
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  const openExternal = (url) => window.api.openExternal(url).catch(() => setNotice("Không mở được liên kết nhóm."));

  // ── connect (Facebook login) ──────────────────────────────────────────────
  const connect = async () => {
    setConn("connecting");
    try {
      setConn(await window.api.startLogin());
    } catch {
      setConn("closed");
      setNotice("Không mở được Facebook. Kiểm tra Chrome hoặc Edge.");
    }
  };

  const selectedGroups = groups.filter((g) => sel.has(g.id));
  const canFill = conn === "authenticated" && sel.size > 0 && caption.trim().length > 0;

  // ── fill run ──────────────────────────────────────────────────────────────
  const startRun = async () => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const items = selectedGroups.map((g) => ({
      id: g.id,
      label: g.label,
      url: g.url,
      state: "queued",
      t: "",
    }));
    setRun({ open: true, items, done: 0, total: items.length });
    try {
      await window.api.runPost({
        caption,
        images: photos.map((p) => p.path),
        groups: selectedGroups.map((g) => g.url),
      });
    } catch (error) {
      setNotice(error.message);
      setRun(prev => ({ ...prev, items: prev.items.map(item => ["queued", "filling"].includes(item.state) ? { ...item, state: "failed" } : item) }));
    } finally { active.current = false; setBusy(false); }
  };
  const closeRun = () => setRun((r) => ({ ...r, open: false }));

  const primary = () => {
    if (conn !== "authenticated")
      return (
        <button
          className="btn-accent lg"
          onClick={connect}
          disabled={conn === "connecting"}
        >
          <Ic.link size={17} /> <span>Connect Facebook</span>
        </button>
      );
    return (
      <button className="btn-accent lg" onClick={startRun} disabled={!canFill || busy}>
        <Ic.arrowR size={17} />{" "}
        <span>
          Fill {sel.size} group{sel.size === 1 ? "" : "s"}
        </span>
      </button>
    );
  };

  const appStyle = {
    "--accent": t.accent,
    "--accent-soft": t.accent + "22",
    "--accent-line": t.accent + "55",
  };

  return (
    <div className="desktop">
      <div
        className="app"
        style={appStyle}
        data-members={t.showMembers ? "1" : "0"}
      >
        {/* header */}
        <header className="appbar">
          <div className="brand">
            <BrushMark size={40} radius={0.27} />
            <Wordmark />
          </div>
          <div className="brand-tag">
            Stage one caption + your photos into every selected Facebook group.
          </div>
          <div style={{ flex: 1 }} />
          <div className="safety">
            <Ic.lock size={14} /> Never posts — drafts only
          </div>
          <ConnPill state={conn} onConnect={connect} />
          {primary()}
        </header>

        {notice && <div role="alert">{notice} <button onClick={() => setNotice("")}>Đóng</button></div>}
        {/* workspace */}
        <div className="work">
          <section className="col col-left">
            <ComposePane
              caption={caption}
              setCaption={setCaption}
              templates={templates}
              setTemplates={setTemplates}
              photos={photos}
              setPhotos={setPhotos}
              onAddPhotos={addPhotos}
              onDropFiles={addPhotoPaths}
              dense={dense}
            />
          </section>
          <section className="col col-right">
            <GroupsPane
              groups={groups}
              setGroups={setGroups}
              sel={sel}
              setSel={setSel}
              folders={folders}
              setFolders={setFolders}
              dense={dense}
              onNotice={setNotice}
              onOpen={openExternal}
            />
          </section>
        </div>

        <RunDrawer
          open={run.open}
          onClose={closeRun}
          runItems={run.items}
          done={run.done}
          total={run.total}
          onOpen={openExternal}
        />
      </div>

      <TweaksPanel>
        <TweakSection label="Appearance" />
        <TweakColor
          label="Accent"
          value={t.accent}
          options={["#3a9be8", "#4fae84", "#9a7ee0", "#d7a24c"]}
          onChange={(v) => setTweak("accent", v)}
        />
        <TweakRadio
          label="Density"
          value={t.density}
          options={["regular", "compact"]}
          onChange={(v) => setTweak("density", v)}
        />
        <TweakSection label="Groups list" />
        <TweakToggle
          label="Show member counts"
          value={t.showMembers}
          onChange={(v) => setTweak("showMembers", v)}
        />
      </TweaksPanel>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
