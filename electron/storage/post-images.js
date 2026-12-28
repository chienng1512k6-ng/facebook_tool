const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { storeImage, assetPath } = require('./media');
const { transaction } = require('./connection');

function postImages(db, dir) {
  const current = () => db.prepare('SELECT id FROM posts WHERE is_current=1').get()?.id;
  function writable(id) {
    if (typeof id !== 'string' || !db.prepare("SELECT id FROM posts WHERE id=? AND status='draft'").get(id))
      throw new Error('Không thể sửa ảnh của bài này.');
    return id;
  }
  function list(post = current()) {
    return db.prepare('SELECT id,asset_key,mime,original_name FROM post_images WHERE post_id=? ORDER BY position').all(post ?? null).map(row => {
      const path = assetPath(dir,row.asset_key,row.mime);
      return { id:row.id,name:row.original_name,path,preview:pathToFileURL(path).href };
    });
  }
  async function add(paths, id = current()) {
    if (!Array.isArray(paths) || paths.length>100 || paths.some(p => typeof p !== 'string'))
      throw new Error('Danh sách ảnh không hợp lệ (tối đa 100 ảnh mỗi lần nhập).');
    writable(id);
    const assets = [];
    for (const path of paths) assets.push(await storeImage(dir,path));
    return transaction(db, () => {
      const post = writable(id);
      const existing = new Set(db.prepare('SELECT asset_key FROM post_images WHERE post_id=?').all(post).map(r => r.asset_key));
      let position = db.prepare('SELECT coalesce(max(position),-1)+1 AS n FROM post_images WHERE post_id=?').get(post).n;
      const insert = db.prepare('INSERT INTO post_images(id,post_id,position,asset_key,original_name,mime,byte_size,created_at) VALUES(?,?,?,?,?,?,?,?)');
      for (const a of assets) {
        if (existing.has(a.asset_key)) continue;
        insert.run(randomUUID(),post,position++,a.asset_key,a.original_name,a.mime,a.byte_size,Date.now());
        existing.add(a.asset_key);
      }
      db.prepare('UPDATE posts SET updated_at=? WHERE id=?').run(Date.now(),post);
      return list(post);
    });
  }
  function setOrder(ids, expected, id = current()) {
    if (!Array.isArray(ids) || new Set(ids).size!==ids.length) throw new Error('Thứ tự ảnh không hợp lệ.');
    return transaction(db, () => {
      const post = writable(id);
      const before = list(post);
      if (!Array.isArray(expected) || before.length !== expected.length || before.some((r,i) => r.id !== expected[i]))
        throw new Error('Danh sách ảnh đã thay đổi.');
      if (ids.some(id => !before.some(row => row.id===id))) throw new Error('Ảnh không thuộc bài hiện tại.');
      for (const row of before) if (!ids.includes(row.id)) db.prepare('DELETE FROM post_images WHERE post_id=? AND id=?').run(post,row.id);
      const offset = db.prepare('SELECT coalesce(max(position),0)+1 AS n FROM post_images WHERE post_id=?').get(post).n;
      db.prepare('UPDATE post_images SET position=position+? WHERE post_id=?').run(offset,post);
      ids.forEach((id,i) => db.prepare('UPDATE post_images SET position=? WHERE post_id=? AND id=?').run(i,post,id));
      db.prepare('UPDATE posts SET updated_at=? WHERE id=?').run(Date.now(),post);
      return list(post);
    });
  }
  return { list, add, setOrder };
}
module.exports = { postImages };
