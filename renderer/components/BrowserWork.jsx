import { Button, Field, Panel } from "./ui";
import { GroupPicker } from "./GroupBrowser";

export function WorkDelay({ value, onChange }) {
  const [custom, setCustom] = React.useState(![60,180,300,600].includes(value));
  return <div className="actions">
    <Field label="Khoảng nghỉ giữa các nhóm">
      <select value={custom ? "custom" : value} onChange={e => {
        const option=e.target.value;
        setCustom(option==="custom");
        if (option!=="custom") onChange(Number(option));
      }}>
        {[1,3,5,10].map(m=><option key={m} value={60*m}>{m} phút</option>)}
        <option value="custom">Tùy chỉnh</option>
      </select>
    </Field>
    {custom && <>
      <Field label="Phút">
        <input type="number" min="0" max="1440" value={Math.floor(value/60)}
          onChange={e=>onChange(Math.max(0,Math.min(1440,Math.trunc(Number(e.target.value))))*60+value%60)}/>
      </Field>
      <Field label="Giây">
        <input type="number" min="0" max="59" value={value%60}
          onChange={e=>onChange(Math.floor(value/60)*60+Math.max(0,Math.min(59,Math.trunc(Number(e.target.value)))))}/>
      </Field>
    </>}
  </div>;
}

export const validDelay = value => Number.isInteger(value) && value>=1 && value<=86400;

export function AccountWorkStatus({ notify, kind="post" }) {
  const [state,setState]=React.useState(null);
  const [working,setWorking]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    const refresh=()=>window.api.browserJobsState().then(value=>{
      if(live) setState(value);
    }).catch(()=>{});
    refresh();
    const timer=setInterval(refresh,1000);
    return ()=>{live=false;clearInterval(timer);};
  },[]);
  if(!state) return null;
  const seconds=kind==="post" ? Math.max(0,Math.ceil((state.post_after-Date.now())/1000)) : 0;
  if(state.blocked_reason) return <div role="alert">
    <p>Dừng thao tác của tài khoản: {state.blocked_reason==="verification" ? "Facebook yêu cầu xác minh." : "Facebook hạn chế thao tác."}</p>
    {state.blocked_at && <p>{state.blocked_source==="post" ? "Nguồn: Đăng bài" :
      state.blocked_source==="join" ? "Nguồn: Gia nhập nhóm" : "Không rõ nguồn"} · {new Date(state.blocked_at).toLocaleString("vi-VN")}</p>}
    <p>Chỉ tiếp tục sau khi bạn đã kiểm tra và xử lý trên Facebook.</p>
    <Button disabled={working} onClick={async()=>{
      setWorking(true);
      try { await window.api.unblockBrowserJobs(); } catch(error) {notify(error);}
      finally {setWorking(false);}
    }}>Tôi đã kiểm tra — bỏ dừng tài khoản</Button>
  </div>;
  return seconds>0 ? <p role="status">Khoảng nghỉ còn {Math.floor(seconds/60)} phút {seconds%60} giây.</p> : null;
}

const labels={queued:"Đang chờ",checking:"Đang kiểm tra",sending:"Đang gửi",joined:"Đã tham gia",
  requested:"Đã gửi yêu cầu / chờ duyệt",manual:"Cần xử lý thủ công",unsupported:"Không hỗ trợ Page",
  failed:"Lỗi",unknown:"Chưa rõ kết quả",cancelled:"Đã hủy",paused:"Tạm dừng",done:"Đã xử lý"};
const reasons={identity_unverified:"Không xác minh được Page đích hoặc URL nhóm",
  app_restarted:"Ứng dụng đã khởi động lại",user_request:"Người dùng yêu cầu dừng",execution_error:"Lỗi xử lý tác vụ",
  page_identity_missing:"Không đọc được danh tính Page đang hoạt động",
  page_identity_mismatch:"Page thực tế khác Page đích",
  group_unverified:"Không xác minh được nhóm",
  group_mismatch:"URL hoặc ID nhóm không khớp",
  page_not_ready:"Trang chưa tải xong",
  login_redirect:"Trang chuyển sang đăng nhập",
  controls_unverified:"Không xác minh được điều khiển của nhóm",
  session_unavailable:"Chưa kết nối Facebook", verification:"Facebook yêu cầu xác minh",
  posting_restricted:"Facebook hạn chế thao tác",page_not_supported:"Nhóm không cho Page tham gia",
  form_requires_user:"Cần tự hoàn tất biểu mẫu hoặc quy tắc của nhóm",navigation_failed:"Không tải được trang nhóm",
  no_membership_signal:"Không thấy tín hiệu xác nhận",click_uncertain:"Không rõ kết quả sau cú bấm",
  interrupted_after_click:"Gián đoạn khi trạng thái đã được đánh dấu gửi"};

export function PageJoinDialog({ folders, close, notify }) {
  const [pageId,setPageId]=React.useState("");
  const validPage=/^\d{1,24}$/.test(pageId);
  const [groups,setGroups]=React.useState([]);
  const [diagnostic,setDiagnostic]=React.useState(null);
  const [pick,setPick]=React.useState(false);
  const [batches,setBatches]=React.useState([]);
  const [batch,setBatch]=React.useState(null);
  const [page,setPage]=React.useState(0);
  const [targets,setTargets]=React.useState([]);
  const [result,setResult]=React.useState("");
  const locked=React.useRef(false);
  const [busy,setBusy]=React.useState(false);
  React.useEffect(()=>{
    let live=true;
    const poll=async()=>{
      try {
        const rows=await window.api.listJoinBatches();
        const selected=batch ? await window.api.listJoinTargets(batch,page) : [];
        if(live){setBatches(rows);setTargets(selected);}
      } catch {if(live)setResult("Không đọc được hàng đợi gia nhập.");}
    };
    poll();
    const timer=setInterval(poll,1000);
    return ()=>{live=false;clearInterval(timer);};
  },[batch,page]);
  async function act(fn){
    if(locked.current)return;
    locked.current=true;setBusy(true);
    try {await fn();} catch(error){notify(error);}
    finally{locked.current=false;setBusy(false);}
  }
  const selected=batches.find(row=>row.id===batch);
  return <>
    <Panel title="Gia nhập nhóm bằng Page" action={<Button onClick={close}>Đóng phần gia nhập</Button>}>
      <p>Chuyển sang Page đích trong trình duyệt. ID nhập chỉ để đối chiếu; nếu không xác minh được Page đang hoạt động, tool không gửi yêu cầu.</p>
      <Field label="Page ID đích"><input inputMode="numeric" maxLength={24} value={pageId}
        onChange={e=>{setPageId(e.target.value.trim());setDiagnostic(null);}}/></Field>
      <Button onClick={()=>setPick(true)}>Chọn nhóm ({groups.length})</Button>
      <Button disabled={busy||!validPage||groups.length!==1} onClick={()=>act(async()=>{
        setDiagnostic(null);
        setDiagnostic(await window.api.probeJoinGroup(pageId,groups[0].url));
      })}>Chẩn đoán 1 nhóm (chỉ đọc)</Button>
      {diagnostic && <div role="status">
        <p>Page đích: {diagnostic.expectedPage ?? "—"} · Đọc được: {diagnostic.actualPage ?? "—"}</p>
        <p>{reasons[diagnostic.reason] ?? labels[diagnostic.status] ?? "Có nút Tham gia — chưa bấm"}</p>
        <p>URL yêu cầu: {diagnostic.requestedUrl ?? "—"} · URL cuối: {diagnostic.finalUrl ?? "Không ghi được URL an toàn"}</p>
        <p>Bước: {diagnostic.step ?? "Phiên trình duyệt"}</p>
      </div>}
      <Button primary disabled={busy||!groups.length||!validPage}
        onClick={()=>act(async()=>{
          const row=await window.api.createJoinBatch(pageId,groups.map(group=>group.id));
          setBatch(row.id);setPage(0);setTargets([]);
          const details=`${row.duplicates} nhóm đã có trong lượt trước; ${row.unavailable} nhóm không còn khả dụng.`;
          setResult(row.added ? `Đã xếp ${row.added} nhóm. ${details}` :
            `Không tạo lượt mới. ${details}` +
            (row.existingStatus==="paused" ? " Đã chọn lượt cũ đang tạm dừng; chưa tự tiếp tục." :
              row.id ? " Đã chọn lượt cũ để bạn kiểm tra." : ""));
        })}>Xác nhận xếp lượt gia nhập</Button>
      <p role="status">{result}</p>
      <AccountWorkStatus kind="join" notify={notify}/>
      <Field label="Lượt gia nhập">
        <select value={batch??""} onChange={e=>{setBatch(e.target.value||null);setPage(0);setTargets([]);}}>
          <option value="">Chọn lượt</option>
          {batches.map(row=><option key={row.id} value={row.id}>
            {row.page_id==="current-session"?"Lượt cũ không có Page đích":row.page_id} · {labels[row.status]} · còn {row.remaining}/{row.total}
          </option>)}
        </select>
      </Field>
      {selected && <>
        {selected.status==="paused" && selected.pause_reason &&
          <p>Lượt này tạm dừng: {reasons[selected.pause_reason] ?? "Cần kiểm tra"} · {selected.pause_source==="user"?"Người dùng":"Ứng dụng"}
            {selected.paused_at ? " · "+new Date(selected.paused_at).toLocaleString("vi-VN") : ""}</p>}
        {selected.page_id==="current-session" && <p>Lượt cũ không có Page đích. Hủy mục chờ rồi xếp lượt mới với Page cần xác minh.</p>}
        <div className="actions">
          {selected.status==="queued" && <Button disabled={busy} onClick={()=>act(()=>window.api.controlJoinBatch(batch,"pause"))}>Tạm dừng</Button>}
          {selected.status==="paused" && selected.page_id!=="current-session" && <Button disabled={busy} onClick={()=>act(()=>window.api.controlJoinBatch(batch,"resume"))}>Tiếp tục</Button>}
          {["queued","paused"].includes(selected.status) && <Button disabled={busy} onClick={()=>act(()=>window.api.controlJoinBatch(batch,"cancel"))}>Hủy các mục chờ</Button>}
        </div>
        <ul>{targets.map(target=><li key={target.url}>{target.label} — {labels[target.status]}
          {reasons[target.reason] && <> · {reasons[target.reason]}</>}
        </li>)}</ul>
        <div className="actions">
          <Button disabled={page===0} onClick={()=>setPage(page-1)}>Trang trước</Button>
          <Button disabled={(page+1)*50>=selected.total} onClick={()=>setPage(page+1)}>Trang sau</Button>
        </div>
      </>}
    </Panel>
    {pick && <GroupPicker folders={folders} selected={groups} close={()=>setPick(false)}
      confirm={rows=>{setGroups(rows);setPick(false);}}/>}
  </>;
}
