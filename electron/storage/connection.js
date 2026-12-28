const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { normalize } = require('./workspace-data');
const repo = require('./repository');

function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function legacySource(dir) {
  const json = path.join(dir,'settings.json');
  const bak = json+'.bak';
  const files = [json,bak].flatMap(file => {
    try { return [[file,fs.readFileSync(file)]]; }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  });
  if (!files.length) {
    return { kind:'fresh_install', digest:null, data:normalize({ caption:'',groups:[],folders:[],templates:[] },true) };
  }
  const backup = fs.mkdtempSync(path.join(dir,'pre-sqlite-'));
  let bytes;
  for (const [file,content] of files) {
    const copy = path.join(backup,path.basename(file));
    fs.writeFileSync(copy,content,{ flag:'wx',flush:true });
    if (!fs.readFileSync(copy).equals(content)) throw new Error('Không xác minh được bản sao lưu.');
    if (file === json) bytes = content;
  }
  if (!bytes) throw new Error('Chỉ có settings.json.bak. Hãy chọn bản phục hồi trước khi nhập.');
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
  catch { throw new Error('settings.json sai định dạng UTF-8/JSON. Bản gốc được giữ nguyên.'); }
  return { kind:'legacy_json',digest:createHash('sha256').update(bytes).digest('hex'),data:normalize(data,true) };
}

function verify(db) {
  if (db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
    throw new Error('Kiểm tra toàn vẹn SQLite không đạt.');
}

function migratePostGroups(db) {
  db.exec(fs.readFileSync(path.join(__dirname,'post-groups.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(3,'post_groups',?,'schema')").run(Date.now());
}

function migrateChromeGroups(db){
  db.exec(fs.readFileSync(path.join(__dirname,'chrome-groups.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(4,'chrome_joined_groups',?,'schema')").run(Date.now());
}

function migratePublish(db) {
  db.exec(fs.readFileSync(path.join(__dirname,'publish.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(5,'publish',?,'schema')").run(Date.now());
}

function createExecutionSteps(db) {
  db.exec(`CREATE TABLE execution_steps (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    step TEXT NOT NULL,
    result TEXT NOT NULL CHECK(result IN ('waiting','ok','failed','skipped')),
    reason TEXT,
    structure TEXT CHECK(structure IS NULL OR json_valid(structure)),
    occurred_at INTEGER NOT NULL,
    FOREIGN KEY(run_id,target_id) REFERENCES run_targets(run_id,id) ON DELETE RESTRICT
  ) STRICT;
  CREATE INDEX execution_steps_run ON execution_steps(run_id,id);`);
}

function migrateExecutionSteps(db) {
  createExecutionSteps(db);
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(6,'execution_steps',?,'schema')").run(Date.now());
}

function rebuildExecutionTables(db, file, oldVersion) {
  db.exec(fs.readFileSync(path.join(__dirname,file),'utf8'));
  createExecutionSteps(db);
  db.exec(`INSERT INTO run_targets SELECT * FROM run_targets_v${oldVersion};
    INSERT INTO activity_logs SELECT * FROM activity_logs_v${oldVersion};
    INSERT INTO execution_steps SELECT * FROM execution_steps_v${oldVersion};
    DROP TABLE execution_steps_v${oldVersion};
    DROP TABLE activity_logs_v${oldVersion};
    DROP TABLE run_targets_v${oldVersion};`);
}

function migrateReconcile(db) {
  rebuildExecutionTables(db,'reconcile.sql',6);
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(7,'reconcile',?,'schema')").run(Date.now());
}

function migrateSubmitClicked(db) {
  rebuildExecutionTables(db,'submit-clicked.sql',7);
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(8,'submit_clicked',?,'schema')").run(Date.now());
}

function migrateDetachablePosts(db) {
  db.exec(fs.readFileSync(path.join(__dirname,'detachable-posts.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(9,'detachable_posts',?,'schema')").run(Date.now());
}

function migrateBrowserJobs(db) {
  db.exec(fs.readFileSync(path.join(__dirname,'browser-jobs.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(10,'browser_jobs',?,'schema')").run(Date.now());
}

function migrateCancelledJoins(db) {
  db.exec(fs.readFileSync(path.join(__dirname,'requeue-cancelled-joins.sql'),'utf8'));
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(11,'requeue_cancelled_joins',?,'schema')").run(Date.now());
}

function migrateJoinPause(db) {
  db.exec(`ALTER TABLE page_join_batches ADD COLUMN pause_source TEXT;
    ALTER TABLE page_join_batches ADD COLUMN pause_reason TEXT;
    ALTER TABLE page_join_batches ADD COLUMN paused_at INTEGER;
    ALTER TABLE browser_job_state ADD COLUMN blocked_source TEXT;`);
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(12,'join_pause_metadata',?,'schema')").run(Date.now());
}

function migratePublishIdentity(db) {
  for (const table of ["runs","schedules"]) {
    db.exec("ALTER TABLE " + table + " ADD COLUMN expected_page_id TEXT CHECK(expected_page_id IS NULL OR (length(expected_page_id) BETWEEN 1 AND 24 AND expected_page_id NOT GLOB '*[^0-9]*'))");
  }
  db.exec("CREATE TRIGGER immutable_run_page BEFORE UPDATE OF expected_page_id ON runs WHEN NEW.expected_page_id IS NOT OLD.expected_page_id BEGIN SELECT RAISE(ABORT,'immutable run identity'); END");
  db.prepare("INSERT INTO schema_migrations(version,name,applied_at,source_kind) VALUES(13,'publish_identity',?,'schema')").run(Date.now());
}

function openWorkspace(dir) {
  const file = path.join(dir,'facebook-tools.db');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=1200; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) throw new Error('SQLite không bật khóa ngoại.');
    transaction(db, () => {
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      if (tables.length) {
        if (!tables.some(t => t.name==='schema_migrations')) throw new Error('Database không nhận diện được.');
        const markers = db.prepare('SELECT version,source_kind FROM schema_migrations ORDER BY version').all();
        if (markers.length<2 || markers.length>13 || markers[0].version!==1 || markers[0].source_kind!=='schema' ||
            markers[1].version!==2 || !['fresh_install','legacy_json'].includes(markers[1].source_kind) ||
            markers.slice(2).some((marker,i)=>marker.version!==i+3 || marker.source_kind!=='schema'))
          throw new Error('Phiên bản schema hoặc dấu chuyển dữ liệu chưa được hỗ trợ.');
        if (markers.length===2) migratePostGroups(db);
        if(markers.length<4)migrateChromeGroups(db);
        if(markers.length<5)migratePublish(db);
        if(markers.length<6)migrateExecutionSteps(db);
        if(markers.length<7)migrateReconcile(db);
        if(markers.length<8)migrateSubmitClicked(db);
        if(markers.length<9)migrateDetachablePosts(db);
        if(markers.length<10)migrateBrowserJobs(db);
        if(markers.length<11)migrateCancelledJoins(db);
        if(markers.length<12)migrateJoinPause(db);
        if(markers.length<13)migratePublishIdentity(db);
        verify(db);
        return;
      }
      const source = legacySource(dir);
      const now = Date.now();
      db.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
      const mark = db.prepare('INSERT INTO schema_migrations(version,name,applied_at,source_kind,source_digest) VALUES(?,?,?,?,?)');
      mark.run(1,'workspace_v1',now,'schema',null);
      db.prepare('INSERT INTO facebook_accounts(id,created_at,updated_at) VALUES(1,?,?)').run(now,now);
      db.prepare('INSERT INTO posts(id,is_current,created_at,updated_at) VALUES(?,1,?,?)').run(randomUUID(),now,now);
      repo.write(db,source.data);
      if (!isDeepStrictEqual(source.data,repo.read(db))) throw new Error('Đối soát dữ liệu nhập không đạt.');
      migratePostGroups(db);
      migrateChromeGroups(db);
      migratePublish(db);
      migrateExecutionSteps(db);
      migrateReconcile(db);
      migrateSubmitClicked(db);
      migrateDetachablePosts(db);
      migrateBrowserJobs(db);
      migrateCancelledJoins(db);
      migrateJoinPause(db);
      migratePublishIdentity(db);
      verify(db);
      mark.run(2,'initial_workspace',now,source.kind,source.digest);
    });
    return db;
  } catch (error) { db.close(); throw error; }
}
module.exports = { openWorkspace, transaction };
