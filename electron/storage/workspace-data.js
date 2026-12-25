const { randomUUID } = require('node:crypto');
const { groupUrl } = require('../validation');
const { DEFAULT_FOLDERS, DEFAULT_TEMPLATES, DUOS } = require('./defaults');

function requireValue(ok, location) {
  if (!ok) throw new Error('Dữ liệu không hợp lệ hoặc trùng tại ' + location);
}
function fields(obj, keys, at) {
  requireValue(obj && typeof obj === 'object' && !Array.isArray(obj), at);
  requireValue(Object.keys(obj).every(k => keys.includes(k)), at + ' (trường ngoài thiết kế)');
}
function rows(values, at, keys, convert, legacy) {
  requireValue(Array.isArray(values), at);
  const ids = new Set();
  return values.map((row, i) => {
    const location = at + '[' + i + ']';
    fields(row, keys, location);
    const id = row.id === undefined && legacy ? randomUUID() : row.id;
    requireValue(typeof id === 'string' && id.trim() && !ids.has(id), location + '.id');
    ids.add(id);
    return { id, ...convert(row, location, i) };
  });
}
function string(value, location, nonempty = false) {
  requireValue(typeof value === 'string' && (!nonempty || value.trim()), location);
  return value;
}
const color = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const defaultAppearance = { accent: '#3a9be8', density: 'regular', showMembers: true };

function normalize(data, legacy = false) {
  fields(data, ['caption','groups','folders','templates','timezone','appearance'], 'workspace');
  const caption = string(data.caption, 'caption');
  const folders = rows(data.folders === undefined && legacy ? DEFAULT_FOLDERS : data.folders, 'folders',
    ['id','name','short','color'], (f, at) => {
      requireValue(f.color == null || color(f.color), at + '.color');
      return { name: string(f.name, at, true), short: string(f.short === undefined ? '' : f.short, at), color: f.color ?? null };
    }, legacy);
  const folderIds = new Set(folders.map(f => f.id));
  const urls = new Set();
  const groups = rows(data.groups, 'groups', ['id','url','label','gid','folder','members','duo','enabled'], (g, at, i) => {
    let url;
    try { url = groupUrl(g.url); } catch { requireValue(false, at + '.url'); }
    requireValue(!urls.has(url), at + '.url');
    urls.add(url);
    const folder = g.folder === undefined ? (folders[0]?.id || '') : g.folder;
    requireValue(folder === '' || folderIds.has(folder), at + '.folder');
    const duo = g.duo === undefined ? DUOS[i % DUOS.length] : g.duo;
    requireValue(Array.isArray(duo) && duo.length === 2 && duo.every(color), at + '.duo');
    requireValue(g.enabled === undefined || typeof g.enabled === 'boolean', at + '.enabled');
    const optional = (key, fallback) => string(g[key] === undefined ? fallback : g[key], at + '.' + key);
    return { label: optional('label','Facebook group'), url, gid: optional('gid',url.split('/').pop()),
      folder, members: optional('members','—'), duo, enabled: g.enabled !== false };
  }, legacy);
  const templates = rows(data.templates === undefined && legacy ? DEFAULT_TEMPLATES : data.templates, 'templates',
    ['id','name','body','category'], (t, at) => ({ name: string(t.name, at, true), body: string(t.body, at),
      category: string(t.category === undefined ? '' : t.category, at) }), legacy);
  const timezone = data.timezone === undefined ? 'Asia/Ho_Chi_Minh' : string(data.timezone,'timezone',true);
  try { new Intl.DateTimeFormat('vi', { timeZone: timezone }); } catch { requireValue(false,'timezone'); }
  const appearance = data.appearance === undefined ? defaultAppearance : data.appearance;
  fields(appearance, Object.keys(defaultAppearance), 'appearance');
  requireValue(color(appearance.accent) && ['regular','compact'].includes(appearance.density) &&
    typeof appearance.showMembers === 'boolean','appearance');
  return { caption, folders, groups, templates, timezone, appearance };
}
module.exports = { normalize };
