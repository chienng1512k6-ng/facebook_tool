const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { validateImage } = require('../validation');

// Only app-owned, immutable assets. No automatic deletion of committed files.
const extensions = Object.freeze({ 'image/jpeg':'.jpg', 'image/png':'.png', 'image/gif':'.gif', 'image/webp':'.webp' });
function assetPath(userData,key,mime) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || !Object.hasOwn(extensions,mime))
    throw new Error('Khóa ảnh không hợp lệ.');
  return path.join(userData,'media',key + extensions[mime]);
}

async function storeImage(userData, source) {
  const dir = path.join(userData,'media');
  await fs.mkdir(dir,{recursive:true});
  if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('Thư mục media không hợp lệ.');
  await validateImage(source);
  const ext = path.extname(source).toLowerCase();
  const staged = path.join(dir,randomUUID()+ext);
  await fs.copyFile(source,staged,fs.constants.COPYFILE_EXCL);
  try {
    await validateImage(staged);
    const bytes = await fs.readFile(staged);
    const key = createHash('sha256').update(bytes).digest('hex');
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/'+ext.slice(1);
    const file = assetPath(userData,key,mime);
    try { await fs.link(staged,file); }
    catch (e) {
      if (e.code!=='EEXIST') throw e;
      if (!(await fs.lstat(file)).isFile() || !(await fs.readFile(file)).equals(bytes)) throw new Error('Asset không hợp lệ.');
    }
    return { asset_key:key,original_name:path.basename(source),byte_size:bytes.length,
      mime };
  } finally { await fs.unlink(staged); }
}
module.exports = { storeImage, assetPath };
