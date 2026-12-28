const fs = require('node:fs/promises');
const path = require('node:path');

const reservedGroupPaths = /^(feed|discover|joins|create|notifications|groups_you_manage|your_groups|search|categories|admin|membership)$/i;

function groupUrl(value) {
  let url;
  try { url = new URL(value); } catch {}
  const match = url?.pathname.match(/^\/groups\/([a-z0-9._-]+)\/?$/i);
  if (!match || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(url.hostname) ||
      reservedGroupPaths.test(match[1])) {
    throw new Error('URL phải là liên kết HTTPS đến một nhóm Facebook cụ thể.');
  }
  return 'https://www.facebook.com/groups/' + match[1].toLowerCase();
}

async function validateImage(file) {
  const bad = () => new Error('Ảnh không tồn tại, không đọc được hoặc sai định dạng.');
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw bad();
  let handle;
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size > 50 * 1024 * 1024) throw bad();
    handle = await fs.open(file, 'r');
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header);
    const ext = path.extname(file).toLowerCase();
    const hex = header.toString('hex', 0, bytesRead);
    const ascii = header.toString('ascii');
    const valid = {
      '.jpg': hex.startsWith('ffd8ff'), '.jpeg': hex.startsWith('ffd8ff'),
      '.png': hex.startsWith('89504e470d0a1a0a'),
      '.gif': /^GIF8[79]a/.test(ascii),
      '.webp': ascii.startsWith('RIFF') && ascii.slice(8) === 'WEBP',
    };
    if (!valid[ext]) throw bad();
  } catch { throw bad(); } finally { await handle?.close(); }
}
module.exports = { groupUrl, reservedGroupPaths, validateImage };

