const fs = require('node:fs');
const path = require('node:path');

function check(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      typeof data.caption !== 'string' || !Array.isArray(data.groups) ||
      !data.groups.every(g => g && typeof g.url === 'string') ||
      ['folders', 'templates'].some(key => data[key] !== undefined &&
        (!Array.isArray(data[key]) || data[key].some(row => !row || typeof row !== 'object')))) {
    throw new Error('Cấu hình không hợp lệ.');
  }
  return data;
}

function load(file) {
  try { return check(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))); }
  catch (e) {
    if (e.code === 'ENOENT') return { caption: '', groups: [] };
    throw new Error('Không đọc được cấu hình. Đã ngừng tự lưu để bảo toàn bản gốc.');
  }
}

function save(file, data) {
  check(data);
  const previous = load(file);
  const dir = fs.mkdtempSync(path.join(path.dirname(file), '.settings-'));
  try {
    const next = path.join(dir, 'next');
    fs.writeFileSync(next, JSON.stringify({ ...previous, ...data }, null, 2), { flush: true });
    if (fs.existsSync(file)) {
      const backup = path.join(dir, 'previous');
      fs.copyFileSync(file, backup);
      fs.renameSync(backup, file + '.bak');
    }
    fs.renameSync(next, file);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
module.exports = { load, save };

