// Storage operations only. Nothing here schedules work or launches a browser.
const { randomUUID } = require('node:crypto');
const { transaction } = require('./connection');

function saveSchedule(db, { id, postId, groupIds, dueAt, timezone='Asia/Ho_Chi_Minh' }) {
  if (!Number.isSafeInteger(dueAt) || dueAt<=Date.now() || !Array.isArray(groupIds) || !groupIds.length)
    throw new Error('Lịch hoặc danh sách nhóm không hợp lệ.');
  new Intl.DateTimeFormat('vi',{timeZone:timezone});
  return transaction(db, () => {
    const post = db.prepare('SELECT title,body FROM posts WHERE id=?').get(postId);
    if (!post) throw new Error('Không tìm thấy bài viết.');
    const media = db.prepare('SELECT asset_key,original_name,mime,byte_size FROM post_images WHERE post_id=? ORDER BY position').all(postId);
    const values = [postId,dueAt,timezone,post.title,post.body,JSON.stringify(media),Date.now()];
    if (id) {
      const update = db.prepare("UPDATE schedules SET post_id=?,due_at=?,timezone=?,title_snapshot=?,body_snapshot=?,images_snapshot_json=?,updated_at=? WHERE id=? AND status='scheduled'").run(...values,id);
      if (!update.changes) throw new Error('Không thể sửa lịch.');
      db.prepare('DELETE FROM schedule_groups WHERE schedule_id=?').run(id);
    } else {
      id = randomUUID();
      db.prepare('INSERT INTO schedules(post_id,due_at,timezone,title_snapshot,body_snapshot,images_snapshot_json,updated_at,id,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(...values,id,values[6]);
    }
    const add = db.prepare('INSERT INTO schedule_groups(schedule_id,group_id,position) SELECT ?,id,? FROM facebook_groups WHERE archived_at IS NULL AND id=?');
    groupIds.forEach((group,i) => {
      if (!add.run(id,i,group).changes) throw new Error('Nhóm không còn khả dụng.');
    });
    return id;
  });
}

function snapshotRun(db,scheduleId,onCreated=()=>{}) {
  return transaction(db, () => {
    const id = randomUUID();
    const row = db.prepare("SELECT * FROM schedules WHERE id=? AND status='scheduled'").get(scheduleId);
    if (!row) throw new Error('Lịch không còn chờ xử lý.');
    db.prepare('INSERT INTO runs(id,schedule_id,source_post_id,title_snapshot,body_snapshot,images_snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id,row.id,row.post_id,row.title_snapshot,row.body_snapshot,row.images_snapshot_json,Date.now());
    const groups = db.prepare('SELECT g.id,g.name,g.canonical_url,s.position FROM schedule_groups s JOIN facebook_groups g ON g.id=s.group_id WHERE s.schedule_id=? ORDER BY s.position').all(scheduleId);
    if (!groups.length) throw new Error('Lịch không có nhóm.');
    const add = db.prepare('INSERT INTO run_targets(id,run_id,group_id,name_snapshot,url_snapshot,position) VALUES(?,?,?,?,?,?)');
    for (const g of groups) add.run(randomUUID(),id,g.id,g.name,g.canonical_url,g.position);
    db.prepare("UPDATE schedules SET status='dispatched',updated_at=? WHERE id=?").run(Date.now(),scheduleId);
    onCreated(id);
    return id;
  });
}
module.exports = { saveSchedule, snapshotRun };
