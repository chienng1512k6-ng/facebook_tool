const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openWorkspace } = require("../electron/storage/connection");
const { workspaceService } = require("../electron/storage/service");
const { browserJobs } = require("../electron/storage/browser-jobs");
const { queueService } = require("../electron/storage/queue-service");
const { browserLease } = require("../electron/browser-lease");
const { pageJoinWorker } = require("../electron/page-join-worker");
const { queueWorker } = require("../electron/queue-worker");
const { updateInterlock } = require("../electron/app-updates");
const { saveSchedule, snapshotRun } = require("../electron/storage/snapshots");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"ft-browser-jobs-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
  return dir;
}

test("Migrate schema 9, preserve existing records, snapshot interval and share cooldown across restarts", t => {
  const dir=fixture(t);
  const ws=workspaceService(dir);
  const id=ws.directory.upsert({label:"Seed",url:"https://facebook.com/groups/100",folder:""});
  const a=ws.posts.create(), b=ws.posts.create();
  for(const post of [a,b]) ws.posts.save(post,{title:"Seed",body:"Fixture",groupIds:[id]});
  ws.close();
  let db=openWorkspace(dir);
  const legacySchedule=saveSchedule(db,{postId:b,groupIds:[id],dueAt:Date.now()+60000});
  db.exec(`DROP TRIGGER immutable_run_post_delay; DROP TRIGGER immutable_run_page;
    ALTER TABLE runs DROP COLUMN expected_page_id; ALTER TABLE schedules DROP COLUMN expected_page_id;
    ALTER TABLE runs DROP COLUMN post_delay; ALTER TABLE schedules DROP COLUMN post_delay;
    DROP TABLE page_join_targets; DROP TABLE page_join_batches; DROP TABLE browser_job_state;
    DELETE FROM schema_migrations WHERE version>=10`);
  db.close();
  db=openWorkspace(dir);
  let now=Date.now()+500;
  let queue=queueService(db,dir,()=>{},()=>now);
  try {
    assert.equal(db.prepare("SELECT max(version) v FROM schema_migrations").get().v,13);
    assert.equal(db.prepare("SELECT post_delay FROM schedules WHERE id=?").get(legacySchedule).post_delay,180);
    const one=queue.create(a,false,"publish",60);
    const timed=saveSchedule(db,{postId:b,groupIds:[id],dueAt:now+60000,mode:"publish",postDelay:300,expectedPage:"123"});
    const two=snapshotRun(db,timed,undefined,{now:now+1});
    assert.equal(db.prepare("SELECT expected_page_id FROM runs WHERE id=?").get(two).expected_page_id,"123");
    assert.throws(()=>db.prepare("UPDATE runs SET expected_page_id=? WHERE id=?").run("999",two),/immutable/);
    assert.equal(queue.run(two).post_delay,300);
    assert.equal(queue.run(one.id).post_delay,60);
    const task=queue.next();
    assert.equal(task.run_id,one.id);
    assert.equal(queue.claim(task),true);
    assert.equal(queue.beginSubmit(task),"send");
    now+=3800;
    queue.finish(task,"submit_clicked",null);
    const ready=now+60000;
    assert.equal(browserJobs(db,()=>now).state().post_after,ready);
    assert.equal(queue.next(),undefined);
    db.close();
    db=openWorkspace(dir);
    queue=queueService(db,dir,()=>{},()=>now);
    now=ready-1;
    assert.equal(queue.next(),undefined);
    now=ready;
    assert.equal(queue.next().run_id,two);
    assert.throws(()=>db.prepare("UPDATE runs SET post_delay=1 WHERE id=?").run(two),/immutable/);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  } finally {db.close();}
});

test("3500 targets, Page isolation, deduplication and unknown-send recovery", t=>{
  const db=openWorkspace(fixture(t));
  try {
    const insert=db.prepare("INSERT INTO facebook_groups(id,name,canonical_url,position,created_at,updated_at) VALUES(?,?,?,?,0,0)");
    const ids=Array.from({length:3500},(_,i)=>"g"+i);
    require("../electron/storage/connection").transaction(db,()=>ids.forEach((id,i)=>insert.run(id,id,"https://www.facebook.com/groups/"+i,i)));
    let now=1000;
    const jobs=browserJobs(db,()=>now);
    const started=performance.now();
    const a=jobs.create("123",ids,60);
    t.diagnostic("Enqueue 3500: "+Math.round(performance.now()-started)+" ms");
    assert.equal(a.added,3500);
    assert.equal(jobs.targets(a.id,69).length,50);
    const b=jobs.create("456",[ids[0]],300);
    assert.equal(b.added,1);
    const pending=jobs.create("789",[ids[0]],180);
    const pendingTarget=jobs.targets(pending.id,0)[0];
    assert.equal(jobs.claim(pendingTarget),true);
    jobs.finish(pendingTarget,"requested",null);
    assert.equal(jobs.create("123",[ids[0]],60).added,0);
    const task=jobs.next();
    jobs.control(a.id,"pause");
    assert.equal(jobs.claim(task),false);
    assert.equal(jobs.list().find(x=>x.id===a.id).pause_source,"user");
    jobs.control(a.id,"resume");
    assert.equal(jobs.claim(task),true);
    assert.equal(jobs.beforeClick(task),true);
    now+=500;
    jobs.recover();
    assert.equal(jobs.targets(a.id,0)[0].status,"unknown");
    assert.equal(jobs.targets(b.id,0)[0].status,"queued");
    assert.equal(jobs.targets(pending.id,0)[0].status,"requested");
    assert.equal(jobs.create("789",[ids[0]],180).added,0);
    assert.deepEqual(jobs.create("123",[ids[0],"missing-id"]),{
      id:a.id,added:0,duplicates:1,unavailable:1,skipped:2,existingStatus:"paused",
    });
    assert.equal(db.prepare("SELECT count(*) n FROM page_join_batches").get().n,3);
    db.prepare("UPDATE browser_job_state SET join_after=?").run(now+180000);
    db.prepare("UPDATE browser_job_state SET post_after=?").run(now+180000);
    jobs.control(a.id,"resume");
    assert.notEqual(jobs.next().url,task.url);
    jobs.block("verification");
    assert.equal(jobs.next(),undefined);
    assert.equal(browserJobs(db).state().blocked_reason,"verification");
    jobs.unblock();
    jobs.control(a.id,"cancel");
    assert.equal(jobs.targets(a.id,0)[0].status,"unknown");
    const replacement=jobs.create("123",[ids[0],ids[1]]);
    assert.equal(replacement.added,1);
    assert.equal(replacement.duplicates,1);
    assert.equal(jobs.targets(a.id,0)[1].status,"cancelled");
    const fresh=jobs.next();
    assert.equal(fresh.batch_id,replacement.id);
    assert.equal(jobs.claim(fresh),true);
    assert.equal(jobs.beforeClick(fresh),true);
    jobs.finish(fresh,"requested",null);
    assert.equal(jobs.targets(a.id,0)[1].status,"cancelled");
    assert.equal(jobs.create("123",[ids[1]]).added,0);
  }finally{db.close();}
});

test("Join adapter exceptions settle checking and sending without automatic retries", async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ft-join-failure-"));
  const ws=workspaceService(dir);
  t.after(()=>{ ws.close(); fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}); });
  const groups=[301,302].map(id=>ws.directory.upsert({label:"Fixture "+id,url:"https://facebook.com/groups/"+id,folder:""}));
  const lease=browserLease();
  for (const [index, clicked] of [false,true].entries()) {
    const {id}=ws.browserJobs.create("123",[groups[index]]);
    const worker=pageJoinWorker(ws.browserJobs,{
      lease,browserState:async()=>"authenticated",
      joinAsPage:async(_job,beforeClick)=>{
        if (clicked) assert.equal(beforeClick(),true);
        throw Error("fixture adapter failure");
      },
    });
    await worker.kick();
    assert.equal(ws.browserJobs.targets(id,0)[0].status,clicked?"unknown":"failed");
    assert.equal(lease.owner,null);
  }
  ws.browserJobs.recover();
  assert.equal(ws.browserJobs.next(),undefined);
});

test("Join worker shares updater lease, commits before closing only its tab and blocks account",async t=>{
  const dir=fixture(t);
  const ws=workspaceService(dir);
  const group=ws.directory.upsert({label:"Group",url:"https://facebook.com/groups/200",folder:""});
  const jobs=ws.browserJobs;
  const batch=jobs.create("123",[group],60);
  const draft=ws.posts.create();
  ws.posts.save(draft,{body:"Fixture",groupIds:[group]});
  const run=ws.queue.create(draft).id;
  const lease=browserLease();
  const gate=updateInterlock({browserLease:lease,blocked:()=>false,wake(){}});
  let closed=0;
  const worker=pageJoinWorker(jobs,{
    lease,browserState:async()=>"authenticated",
    joinAsPage:async(job,beforeClick,open)=>{
      assert.equal(gate.reserve(),null);
      open({close:async()=>{
        assert.equal(jobs.targets(batch.id,0)[0].status,"unknown");
        closed++;
      }});
      assert.equal(beforeClick(),true);
      return ["unknown","posting_restricted"];
    },
  });
  try {
    assert.equal(ws.queue.next().run_id,run);
    const release=gate.reserve();
    await worker.kick();
    assert.equal(jobs.targets(batch.id,0)[0].status,"queued");
    release();
    await worker.kick();
    assert.equal(closed,1);
    assert.equal(jobs.state().blocked_reason,"posting_restricted");
    assert.equal(ws.queue.next(),undefined);
    assert.equal(ws.queue.history.detail(run).targets[0].attempt_count,0);
    jobs.unblock();
    let preparedTabClosed=false;
    await queueWorker(ws.queue,{lease,browserState:async()=>"authenticated",
      runPost:async({registerTab,onProgress})=>{
        registerTab({close:async()=>{preparedTabClosed=true;}});
        onProgress({state:"ready"});
      },
    },dir).kick();
    const target=ws.queue.history.detail(run).targets[0];
    assert.equal(target.status,"prepared");
    assert.equal(target.confirmed_at,null);
    assert.equal(preparedTabClosed,false);
    assert.equal(lease.owner,null);
  }finally{ws.close();}
});

test("Join verifies the Page in the site header and recognizes pending without clicking",{
  skip:!process.env.FB_BROWSER_TEST,
},async(t)=>{
  const { chromium }=require("playwright");
  const { joinAsPage }=require("../electron/page-join-adapter");
  const browser=await chromium.launch({channel:"chrome"});
  try {
    const ctx=await browser.newContext();
    let html;
    let activeId="123";
    await ctx.route("**/*",route=>{
      const header=`<header><nav><a aria-label="Acting as Page" href="/profile.php?id=${activeId}">Page</a></nav></header>`;
      const body=html.startsWith("<head>") ? html.replace("</head>","</head>"+header) : header+html;
      return route.fulfill({contentType:"text/html; charset=utf-8",body});
    });
    const job={page_id:"123",url:"https://www.facebook.com/groups/456"};
    let page, clicks=0;
    const run=async()=>{
      const result=await joinAsPage(ctx,job,()=>{clicks++;return true;},value=>{page=value;},500);
      await page.close();
      return result.slice(0,2);
    };
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main><button>Cancel request</button></main>';
    assert.deepEqual(await run(),["requested",null]);
    assert.equal(clicks,0);
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main>Pages can’t join this group</main>';
    assert.deepEqual(await run(),["unsupported","page_not_supported"]);
    assert.equal(clicks,0);
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main><button onclick="document.querySelector(\'dialog\').showModal()">Join Group</button><dialog><input type="checkbox"><button>Submit</button></dialog></main>';
    assert.deepEqual(await run(),["manual","form_requires_user"]);
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main><button onclick="this.textContent=\'Cancel request\'">Join Group</button></main>';
    assert.deepEqual(await run(),["requested",null]);
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main><button>Join Group</button></main>';
    assert.deepEqual(await run(),["unknown","no_membership_signal"]);
    assert.equal(clicks,3);
    let currentClicks=0;
    const current=()=>joinAsPage(ctx,job,
      ()=>{currentClicks++;return true;},value=>{page=value;},500);
    html='<main><button>Đã tham gia</button></main>';
    assert.deepEqual((await current()).slice(0,2),["joined",null]);
    await page.close();
    assert.equal(currentClicks,0);
    html='<main><button onclick="this.textContent=\'Đã tham gia\'">Tham gia ngay</button></main>';
    assert.deepEqual((await current()).slice(0,2),["joined",null]);
    await page.close();
    assert.equal(currentClicks,1);
    activeId="999";
    assert.deepEqual((await current()).slice(0,2),["manual","page_identity_mismatch"]);
    await page.close();
    assert.equal(currentClicks,1);
    activeId="123";
    const helper=await ctx.newPage();
    await helper.setContent("<button>Fixture</button>");
    const prototype=Object.getPrototypeOf(await helper.locator("button").elementHandle());
    const click=prototype.click;
    const swap=t.mock.method(prototype,"click",async function(options){
      await click.call(this,options);
      if(options?.trial) await this.evaluate(button=>{
        button.ownerDocument.querySelector("header nav a").href="/profile.php?id=999";
      });
    });
    try {
      assert.deepEqual((await current()).slice(0,2),["manual","page_identity_mismatch"]);
      assert.equal(currentClicks,1);
      await page.close();
    } finally {swap.mock.restore();await helper.close();}
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main></main>';
    assert.deepEqual(await run(),["manual","page_not_ready"]);
    html='<head><link rel="canonical" href="https://www.facebook.com/groups/456"></head>'+
      '<nav id="identity"></nav><main></main><script>setTimeout(()=>{'+
      'identity.innerHTML=\'<a aria-label="Acting as Page" href="/profile.php?id=123">Page</a>\';'+
      'document.querySelector("main").innerHTML="<button>Join Group</button>";},100)</script>';
    const alias={...job,url:"https://www.facebook.com/groups/known-slug"};
    const mockRedirect=value=>{
      page=value;
      const goto=value.goto.bind(value);
      value.goto=async (url,options)=>{
        assert.equal(url,alias.url);
        await goto(job.url+"?secret=fixture-secret",options);
        return {request:()=>({redirectedFrom:()=>({url:()=>url,redirectedFrom:()=>null})})};
      };
    };
    const [status,reason,diagnostic]=await joinAsPage(ctx,alias,()=>{assert.fail("Probe must not click");},mockRedirect,1500,true);
    assert.equal(status,"join_available",JSON.stringify({reason,diagnostic}));
    assert.equal(reason,null);
    assert.deepEqual(diagnostic,{step:"membership",expectedPage:"123",actualPage:"123",
      requestedUrl:alias.url,finalUrl:job.url});
    await page.close();
    html='<nav><a aria-label="Acting as Page" href="/profile.php?id=123">Page</a></nav><main><button>Join Group</button></main>';
    const mismatch=await joinAsPage(ctx,alias,()=>{assert.fail("Unproven alias must not click");},mockRedirect,200,true);
    assert.equal(mismatch[1],"group_mismatch");
    await page.close();
  }finally{await browser.close();}
});

test("Vietnamese Page queue displays paused controls and persisted account stop",{
  skip:!process.env.FT_SMOKE,
},async t=>{
  const dir=fixture(t);
  const ws=workspaceService(dir);
  const group=ws.directory.upsert({label:"Fixture",url:"https://facebook.com/groups/200",folder:""});
  ws.browserJobs.create("123",[group],180);
  ws.browserJobs.block("verification");
  ws.close();
  const { _electron }=require("playwright");
  const app=await _electron.launch({args:[".","--user-data-dir="+dir]});
  try {
    const page=await app.firstWindow();
    await page.getByRole("navigation").getByRole("button",{name:"Nhóm Facebook",exact:true}).click();
    await page.getByRole("button",{name:"Gia nhập nhóm bằng Page"}).click();
    assert.equal(await page.getByLabel("Page ID đích").count(),1);
    assert.equal(await page.getByLabel("Khoảng nghỉ giữa các nhóm").count(),0);
    const batches=page.getByLabel("Lượt gia nhập");
    await batches.getByRole("option",{name:/123.*Tạm dừng/}).waitFor({state:"attached"});
    await batches.selectOption({index:1});
    await page.getByRole("button",{name:"Tiếp tục",exact:true}).waitFor();
    await page.getByRole("button",{name:"Hủy các mục chờ"}).waitFor();
    await page.getByRole("alert").getByText(/Facebook yêu cầu xác minh/).waitFor();
    assert.equal(await page.getByRole("button",{name:"Xác nhận xếp lượt gia nhập"}).isEnabled(),false);
  } finally {await app.close();}
});
