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
    return { kind:'fresh_install', digest:null, data:normalize({ caption:'',groups:[] },true) };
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
        if (![2,3].includes(markers.length) || markers[0].version!==1 || markers[0].source_kind!=='schema' ||
            markers[1].version!==2 || !['fresh_install','legacy_json'].includes(markers[1].source_kind) ||
            (markers.length===3 && (markers[2].version!==3 || markers[2].source_kind!=='schema')))
          throw new Error('Phiên bản schema hoặc dấu chuyển dữ liệu chưa được hỗ trợ.');
        if (markers.length===2) migratePostGroups(db);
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
      verify(db);
      mark.run(2,'initial_workspace',now,source.kind,source.digest);
    });
    return db;
  } catch (error) { db.close(); throw error; }
}
module.exports = { openWorkspace, transaction };
