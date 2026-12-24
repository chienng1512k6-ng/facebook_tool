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
  const [folders, setFolders] = React.useState([]);
  const [templates, setTemplates] = React.useState([]);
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
  const hydrated = React.useRef(false);
  const timezone = React.useRef("Asia/Ho_Chi_Minh");
  const active = React.useRef(false);

  // ── load settings + subscribe to run progress ────────────────────────────
  React.useEffect(() => {
    window.api.loadSettings().then((s) => {
      setCaption(s.caption || "");
      setFolders(s.folders);
      timezone.current = s.timezone;
      setTweak(s.appearance);
      if (Array.isArray(s.templates)) setTemplates(s.templates);
      const g = s.groups;
      setGroups(g);
      setSel(new Set(g.filter((x) => x.enabled).map((x) => x.id)));
      setLoaded(true);
    }).catch(error => setNotice(error.message));
    window.api.listImages().then(showImages).catch(error => setNotice(error.message));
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
    if (!hydrated.current) { hydrated.current = true; return; }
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
    window.api.saveSettings({ caption, groups: out, folders, templates, timezone:timezone.current, appearance:t }).catch(error => setNotice(error.message));
  }, [caption, groups, sel, folders, templates, loaded, t]);

  const handleLine = React.useCallback(({ index, state, reason }) => {
    const reasons = { invalid_group: "URL nhóm sai hoặc trùng", session_unavailable: "Không có phiên Facebook khả dụng", fill_failed: "Không điền được bài. Kiểm tra tab Facebook." };
    setRun(prev => {
      const items = prev.items.map((item, i) => i === index ? { ...item, state, t: reasons[reason] || "" } : item);
      return { ...prev, items, done: items.filter(item => item.state === "ready").length };
    });
  }, []);

  // ── photos: real file picker + OS drag-and-drop; thumbnails + dims ────────
  function showImages(rows) {
    setPhotos(rows.map(p => ({ ...p, dims:"", duo:["#1d4e6b","#3b8fb8"] })));
    rows.forEach(p => {
      const image = new Image();
      image.onload = () => setPhotos(prev => prev.map(row => row.id === p.id
        ? { ...row, dims: image.naturalWidth+"×"+image.naturalHeight } : row));
      image.src = p.preview;
    });
  }
  const addPhotoPaths = paths => window.api.addImages(paths).then(showImages).catch(error => setNotice(error.message));
  const orderPhotos = rows => window.api.orderImages(rows.map(p => p.id), photos.map(p => p.id)).then(showImages).catch(error => setNotice(error.message));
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
              setPhotos={orderPhotos}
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
