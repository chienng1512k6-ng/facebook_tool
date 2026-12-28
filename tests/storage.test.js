const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openWorkspace, transaction } = require('../electron/storage/connection');
const { workspaceService } = require('../electron/storage/service');
const { saveSchedule,snapshotRun } = require('../electron/storage/snapshots');
const { postImages } = require('../electron/storage/post-images');
const { assetPath } = require('../electron/storage/media');

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ft-sqlite-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
  return dir;
}
const fixture = () => ({ caption:'Tiếng Việt\n  ', folders:[{id:'c',name:'Đồ ăn',color:'#abc123'}],
  groups:[{id:'g',folder:'c',label:'Nhóm',url:'https://m.facebook.com/groups/Group.1/?ref=x',enabled:false}],
  templates:[{name:'Lặp',body:' A '},{name:'Lặp',body:' B '}] });

test('Fresh install: 19 STRICT tables, FK on and separate schema/import markers', t => {
  const db = openWorkspace(temporary(t));
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM pragma_table_list WHERE strict=1").get().n,19);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
    assert.equal(db.prepare("SELECT count(*) n FROM group_categories").get().n,0);
    assert.equal(db.prepare("SELECT count(*) n FROM templates").get().n,0);
    assert.deepEqual(db.prepare('SELECT source_kind FROM schema_migrations ORDER BY version').all().map(r=>r.source_kind),['schema','fresh_install','schema','schema','schema','schema','schema','schema','schema','schema','schema','schema','schema']);
    assert.throws(()=>db.exec("INSERT INTO facebook_accounts(id,created_at,updated_at) VALUES(2,0,0)"));
    assert.throws(()=>db.exec("INSERT INTO posts(id,template_id,created_at,updated_at) VALUES('p','missing',0,0)"));
  } finally { db.close(); }
});

test('BOM import preserves exact backups, identity, order and text; never reimports', t => {
  const dir=temporary(t), file=path.join(dir,'settings.json');
  const original=Buffer.from('\ufeff'+JSON.stringify(fixture()));
  fs.writeFileSync(file,original); fs.writeFileSync(file+'.bak','prior bytes');
  let service=workspaceService(dir);
  const first=service.load();
  assert.equal(first.caption,fixture().caption);
  assert.deepEqual(first.templates.map(t=>t.body),[' A ',' B ']);
  assert.equal(first.groups[0].id,'g'); assert.equal(first.groups[0].folder,'c');
  assert.equal(first.groups[0].url,'https://www.facebook.com/groups/group.1');
  assert.equal(first.groups[0].enabled,false);
  assert.notEqual(first.templates[0].id,first.templates[1].id);
  service.save({...first,caption:'SQLite only'}); service.close();
  const backup=fs.readdirSync(dir).find(f=>f.startsWith('pre-sqlite-'));
  assert.deepEqual(fs.readFileSync(path.join(dir,backup,'settings.json')),original);
  assert.equal(fs.readFileSync(path.join(dir,backup,'settings.json.bak'),'utf8'),'prior bytes');
  assert.deepEqual(fs.readFileSync(file),original);
  fs.writeFileSync(file,'broken after cutover');
  service=workspaceService(dir);
  try { assert.deepEqual(service.load(),{...first,caption:'SQLite only'}); }
  finally { service.close(); }
});

for (const [name,change] of Object.entries({
  duplicateURL:f=>f.groups.push({...f.groups[0],id:'g2'}),
  duplicateID:f=>f.groups.push({...f.groups[0],url:'https://facebook.com/groups/2'}),
  missingFolder:f=>f.groups[0].folder='absent',
  unknownField:f=>f.extra=true,
  lateConstraint:f=>f.groups[0].label=' ',
})) test('Migration rollback: '+name,t=>{
  const dir=temporary(t), file=path.join(dir,'settings.json'), f=fixture();
  change(f); const bytes=JSON.stringify(f); fs.writeFileSync(file,bytes);
  assert.throws(()=>openWorkspace(dir));
  assert.equal(fs.readFileSync(file,'utf8'),bytes);
  const db=new DatabaseSync(path.join(dir,'facebook-tools.db'));
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table'").get().n,0);
  db.close();
  fs.writeFileSync(file,JSON.stringify(fixture())); openWorkspace(dir).close();
});
for (const [name,file,bytes] of [['bad JSON','settings.json','{'],['backup only','settings.json.bak','{}']])
  test(name+' is not a fresh installation',t=>{
    const dir=temporary(t); fs.writeFileSync(path.join(dir,file),bytes);
    assert.throws(()=>openWorkspace(dir)); assert.equal(fs.readFileSync(path.join(dir,file),'utf8'),bytes);
  });

test('Old rows without IDs; absent defaults vs intentionally empty arrays',t=>{
  const dir=temporary(t);
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({caption:'',groups:[{url:'https://facebook.com/groups/3'}]}));
  const service=workspaceService(dir);
  try {
    const model=service.load();
    assert.ok(model.groups[0].id && model.folders.length && model.templates.length);
    service.save({...model,folders:[],groups:[],templates:[]});
    assert.deepEqual(service.load().folders,[]);
  } finally { service.close(); }
  const empty=temporary(t);
  fs.writeFileSync(path.join(empty,'settings.json'),JSON.stringify({caption:'',groups:[],folders:[],templates:[]}));
  const other=workspaceService(empty);
  assert.deepEqual(other.load().templates,[]); assert.deepEqual(other.load().folders,[]); other.close();
});

test('Workspace CRUD, settings, archived groups, atomic collision and reopen', t=>{
  const dir=temporary(t);
  let s=workspaceService(dir);
  const model=s.load();
  model.folders=[{id:'f',name:'Folder',short:'F',color:null}];
  model.groups=[{id:'g',url:'https://facebook.com/groups/7',label:'Group',folder:'f'}];
  model.templates=[{id:'t',name:'Name',body:'Text'}]; model.timezone='UTC';
  s.save(model);
  const next=s.load(); next.folders[0].name='Edit'; next.groups[0].label='Edit'; next.templates[0].body='New';
  s.save(next);
  assert.throws(()=>s.save({...next,groups:[...next.groups,{...next.groups[0],id:'another'}]}));
  s.close(); s=workspaceService(dir); assert.deepEqual(s.load(),next);
  s.save({...next,groups:[],folders:[],templates:[]}); s.close();
  const db=openWorkspace(dir);
  assert.ok(db.prepare('SELECT archived_at FROM facebook_groups').get().archived_at);
  db.close();
});

test('Images survive reordering, explicit schedule snapshots, immutable history, archive and log constraints',async t=>{
  const dir=temporary(t);
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify(fixture()));
  const db=openWorkspace(dir);
  try {
  const images=postImages(db,dir), input=path.join(dir,'one.png');
  fs.copyFileSync(path.resolve('icon.svg.png'),input);
  const another=path.join(dir,'two.gif');
  fs.writeFileSync(another,Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64'));
  const [a,b]=await images.add([input,another]); fs.unlinkSync(input);
  assert.throws(()=>assetPath(dir,'../bad','image/png'));
  images.setOrder([b.id,a.id],[a.id,b.id]);
  const post=db.prepare('SELECT id FROM posts WHERE is_current=1').get().id;
  const args={postId:post,groupIds:['g'],dueAt:Date.now()+100000};
  const schedule=saveSchedule(db,args);
  assert.throws(()=>db.exec("UPDATE facebook_groups SET archived_at=1 WHERE id='g'"),/pending/);
  db.prepare('UPDATE posts SET body=? WHERE id=?').run('edited',post);
  images.setOrder([],[b.id,a.id]);
  const run=snapshotRun(db,schedule);
  const row=db.prepare('SELECT * FROM runs WHERE id=?').get(run);
  assert.equal(row.body_snapshot,fixture().caption);
  assert.deepEqual(JSON.parse(row.images_snapshot_json).map(i=>i.original_name),['two.gif','one.png']);
  assert.ok(fs.existsSync(a.path)); assert.throws(()=>snapshotRun(db,schedule));
  assert.throws(()=>db.exec("UPDATE runs SET body_snapshot='overwrite'"));
  const target=db.prepare('SELECT id FROM run_targets').get().id;
  const other=saveSchedule(db,args);
  const otherRun=snapshotRun(db,other);
  const log=db.prepare("INSERT INTO activity_logs(run_id,target_id,event_code,actor,occurred_at) VALUES(?,?,'created','system',1)");
  assert.throws(()=>log.run(null,target)); assert.throws(()=>log.run(otherRun,target));
  assert.throws(()=>transaction(db,()=>{db.prepare("UPDATE run_targets SET status='confirmed_posted',prepared_at=1,confirmed_at=2 WHERE id=?").run(target);throw new Error('cancel');}));
  assert.equal(db.prepare('SELECT count(*) AS n FROM activity_logs').get().n,0);
  db.prepare("UPDATE run_targets SET status='confirmed_posted',prepared_at=1,confirmed_at=2 WHERE id=?").run(target);
  assert.equal(db.prepare('SELECT actor FROM activity_logs').get().actor,'user');
  db.exec("UPDATE facebook_groups SET archived_at=1 WHERE id='g'");
  assert.equal(db.prepare('SELECT name_snapshot FROM run_targets LIMIT 1').get().name_snapshot,'Nhóm');
  } finally { db.close(); }
});
test('Busy database fails without overwriting JSON or the previous committed state',t=>{
  const dir=temporary(t), service=workspaceService(dir);
  const lock=new DatabaseSync(path.join(dir,'facebook-tools.db'));
  try {
    const before=service.load();
    lock.exec('BEGIN IMMEDIATE');
    assert.throws(()=>service.save({...before,caption:'blocked'}),/locked|busy/i);
    lock.exec('ROLLBACK');
    assert.deepEqual(service.load(),before);
    assert.equal(fs.existsSync(path.join(dir,'settings.json')),false);
    service.save({...before,caption:'retry'});
    assert.equal(service.load().caption,'retry');
  } finally { lock.close(); service.close(); }
});


test('Phase 2 upgrade imports selected IDs in order exactly once',t=>{
  const dir=temporary(t);
  const file=path.join(dir,'facebook-tools.db');
  const old=new DatabaseSync(file);
  old.exec(fs.readFileSync(path.resolve('electron/storage/schema.sql'),'utf8'));
  old.exec(`INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES
    (1,'workspace_v1',0,'schema'),(2,'initial_workspace',0,'fresh_install');
    INSERT INTO facebook_accounts(id,created_at,updated_at) VALUES(1,0,0);
    INSERT INTO posts(id,body,is_current,created_at,updated_at) VALUES('legacy','saved',1,0,0);
    INSERT INTO facebook_groups(id,name,canonical_url,selected,position,created_at,updated_at) VALUES
    ('second','Second','https://www.facebook.com/groups/2',1,2,0,0),
    ('first','First','https://www.facebook.com/groups/1',1,1,0,0),
    ('off','Off','https://www.facebook.com/groups/3',0,0,0,0);`);
  old.close();
  for(let i=0;i<2;i++){
    const db=openWorkspace(dir);
    try {
      assert.deepEqual(db.prepare('SELECT group_id FROM post_groups ORDER BY position').all().map(r=>r.group_id),['first','second']);
      assert.equal(db.prepare("SELECT body FROM posts WHERE id='legacy'").get().body,'saved');
      assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n,13);
    }finally{db.close();}
  }
});

test('Independent drafts, immutable media, defaults, snapshots and archive/restore',async t=>{
  const dir=temporary(t);
  const service=workspaceService(dir);
  try {
    const model=service.load();
    service.save({...model,groups:[{id:'one',label:'One',url:'https://facebook.com/groups/1',enabled:true}],
      templates:[{id:'sample',name:'Mẫu',body:'Nội dung',category:'Tin'}]});
    const a=service.posts.create({templateId:'sample'});
    const image=path.resolve('icon.svg.png');
    const [asset]=await service.images.add([image],a);
    service.save({...service.load(),groups:[{id:'one',label:'One',url:'https://facebook.com/groups/1',enabled:false}],
      templates:[{id:'sample',name:'Mẫu',body:'Đã sửa',category:'Tin'}]});
    assert.equal(service.posts.get(a).body,'Nội dung');
    const b=service.posts.create();
    assert.equal(service.posts.get(b).groups.length,0);
    const c=service.posts.create({sourceId:a});
    assert.notEqual(a,c);
    assert.equal(service.images.list(c)[0].path,asset.path);
    assert.notEqual(service.images.list(c)[0].id,asset.id);
    service.posts.save(a,{title:'A',body:'Sửa A'});
    assert.equal(service.posts.get(b).body,'');
    assert.equal(service.posts.get(c).body,'Nội dung');
    service.images.setOrder([],service.images.list(c).map(i=>i.id),c);
    assert.ok(fs.existsSync(asset.path));assert.equal(service.images.list(a).length,1);
    service.archiveGroup('one');
    assert.ok(service.posts.get(a).groups[0].archived_at);
    assert.throws(()=>service.posts.save(b,{groupIds:['one']}));
    service.restoreGroup('one');
    assert.equal(service.posts.get(a).groups[0].archived_at,null);
    service.posts.changeStatus(c,'archived');
    assert.throws(()=>service.posts.open(c));
    service.posts.changeStatus(c,'draft');service.posts.open(c);
    assert.equal(service.posts.get(c).is_current,1);
  } finally{service.close();}
  const reopened=workspaceService(dir);
  try{assert.ok(reopened.posts.list().find(p=>p.is_current));assert.equal(reopened.posts.list().length,4)}
  finally{reopened.close()}
});
