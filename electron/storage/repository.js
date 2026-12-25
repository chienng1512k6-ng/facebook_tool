const { isDeepStrictEqual } = require('node:util');

// Table and column names come only from these static repository mappings.
const collections = {
  folders: { table: 'group_categories', columns: ['name','short_name','color'], encode: f => [f.name,f.short,f.color],
    decode: f => ({ id:f.id, name:f.name, short:f.short_name, color:f.color }) },
  templates: { table: 'templates', columns: ['name','body','category'], encode: t => [t.name,t.body,t.category],
    decode: t => ({ id:t.id, name:t.name, body:t.body, category:t.category }) },
  groups: { table: 'facebook_groups', columns: ['name','canonical_url','legacy_gid','category_id','members_label','avatar_colors_json','selected'],
    encode: g => [g.label,g.url,g.gid,g.folder || null,g.members,JSON.stringify(g.duo),Number(g.enabled)],
    decode: g => ({ id:g.id,label:g.name,url:g.canonical_url,gid:g.legacy_gid,folder:g.category_id ?? '',
      members:g.members_label,duo:JSON.parse(g.avatar_colors_json),enabled:!!g.selected }) },
};

function read(db, includeGroups=true) {
  const model = { caption: db.prepare('SELECT body FROM posts WHERE is_current=1').get()?.body ?? '' };
  for (const [key, spec] of Object.entries(collections)) {
    if(key==='groups'&&!includeGroups)continue;
    const filter = key === 'groups' ? ' WHERE archived_at IS NULL' : '';
    model[key] = db.prepare('SELECT * FROM ' + spec.table + filter + ' ORDER BY position,id').all().map(spec.decode);
  }
  for (const row of db.prepare('SELECT key,value_json FROM app_settings').all()) model[row.key] = JSON.parse(row.value_json);
  return model;
}

function write(db, next, { writeCaption = true, includeGroups = true } = {}) {
  const old = read(db,includeGroups);
  const now = Date.now();
  if (writeCaption && next.caption !== old.caption) db.prepare('UPDATE posts SET body=?,updated_at=? WHERE is_current=1').run(next.caption,now);
  for (const [key, spec] of Object.entries(collections)) {
    if(key==='groups'&&!includeGroups)continue;
    if (isDeepStrictEqual(next[key],old[key])) continue;
    const retained = new Set(next[key].map(r => r.id));
    const previous = new Map(old[key].map((row,i) => [row.id,{row,i}]));
    for (const { id } of old[key]) {
      if (retained.has(id)) continue;
      if (key === 'groups') db.prepare('UPDATE facebook_groups SET archived_at=?,updated_at=?,selected=0 WHERE id=?').run(now,now,id);
      else db.prepare('DELETE FROM '+spec.table+' WHERE id=?').run(id);
    }
    const columns = [...spec.columns,'position','updated_at'];
    const insert = db.prepare('INSERT INTO '+spec.table+'(id,created_at,'+columns.join(',')+') VALUES('+Array(columns.length+2).fill('?').join(',')+')');
    const update = db.prepare('UPDATE '+spec.table+' SET '+columns.map(c => c+'=?').join(',')+' WHERE id=?');
    next[key].forEach((row,i) => {
      const before = previous.get(row.id);
      if (before?.i === i && isDeepStrictEqual(row,before.row)) return;
      if(key==='groups'&&before&&before.row.url!==row.url&&db.prepare(`
        SELECT 1 FROM schedule_groups g JOIN schedules s ON s.id=g.schedule_id
        WHERE g.group_id=? AND s.status IN ('scheduled','missed') LIMIT 1`).get(row.id))
        throw new Error('Hãy sửa hoặc hủy lịch liên quan trước khi đổi URL nhóm.');
      const values = [...spec.encode(row),i,now];
      if (before) update.run(...values,row.id);
      else insert.run(row.id,now,...values);
    });
  }
  for (const key of ['timezone','appearance']) {
    if (!isDeepStrictEqual(old[key],next[key])) db.prepare('INSERT INTO app_settings VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
      .run(key,JSON.stringify(next[key]),now);
  }
}
module.exports = { read, write };
