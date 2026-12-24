const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { groupUrl, validateImage } = require('../electron/validation');
const settings = require('../electron/settings');
const poster = require('../electron/poster');
const { chromium } = require('playwright');

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-phase1-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Only direct Facebook group URLs are normalized', () => {
  assert.equal(groupUrl('https://m.facebook.com/groups/Example/?ref=test'), 'https://www.facebook.com/groups/example');
  for (const url of ['http://www.facebook.com/groups/123', 'https://facebook.com.example/groups/123',
    'https://example@facebook.com/groups/123', 'https://facebook.com/groups/feed',
    'https://facebook.com/groups/123/posts/99', 'file:///groups/123']) assert.throws(() => groupUrl(url));
});

test('Validate readable regular images, signature and extension', async t => {
  const dir = temporary(t);
  const image = path.join(dir, 'test.png');
  await assert.rejects(validateImage(image));
  await assert.rejects(validateImage(dir));
  fs.writeFileSync(image, 'not an image');
  await assert.rejects(validateImage(image));
  fs.writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=', 'base64'));
  await validateImage(image);
});

test('JSON backup, invalid JSON and failed replacement preserve original', t => {
  const file = path.join(temporary(t), 'settings.json');
  const initial = { caption: 'old', groups: [], templates: [], extra: 1 };
  settings.save(file, initial);
  settings.save(file, { caption: 'new', groups: [] });
  assert.deepEqual(settings.load(file + '.bak'), initial);
  assert.equal(settings.load(file).extra, 1);
  const before = fs.readFileSync(file);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (src, dest) => {
    if (dest === file) throw new Error('busy');
    rename(src, dest);
  });
  assert.throws(() => settings.save(file, initial));
  assert.deepEqual(fs.readFileSync(file), before);
  mock.mock.restore();
  fs.writeFileSync(file, '{broken');
  assert.throws(() => settings.load(file));
  assert.throws(() => settings.save(file, initial));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});

test('Offline adapter: auth, overlap, per-group failure, successful draft, closed browser', async t => {
  const ctx = new EventEmitter();
  let session = false;
  let address = 'about:blank';
  const logins = { url: () => address, goto: async url => { address = url; }, bringToFront: async () => {},
    locator: () => ({ first: () => ({ isVisible: async () => session }) }) };
  ctx.pages = () => [logins];
  ctx.cookies = async () => session ? [{ name: 'c_user', value: 'test' }] : [];
  let opens = 0;
  let filled = '';
  const field = { or() { return this; }, elementHandle() { return this; }, first() { return this; }, count: async () => 1, click: async () => {},
    isVisible: async () => true, waitFor: async () => {}, getByRole() { return this; },
    fill: async value => { filled = value; } };
  ctx.newPage = async () => {
    if (++opens === 1) throw new Error('closed tab');
    let url;
    return { goto: async value => { url = value; }, url: () => url, getByText: () => field, getByRole: () => field };
  };
  t.mock.method(chromium, 'launchPersistentContext', async () => ctx);
  assert.equal(await poster.openLogin('unused'), 'login_required');
  session = true;
  address = 'https://www.facebook.com/';
  assert.equal(await poster.browserState(), 'authenticated');
  address += 'checkpoint/';
  assert.equal(await poster.browserState(), 'verification');
  address = 'https://www.facebook.com/';
  const events = [];
  const input = { caption: 'draft', images: [], groups: ['https://facebook.com/groups/1', 'https://facebook.com/groups/2'], onProgress: event => events.push(event) };
  const first = poster.runPost(input);
  await assert.rejects(poster.runPost(input), /một lượt/);
  await first;
  assert.deepEqual(events.map(e => [e.index, e.state]), [[0,'filling'],[0,'failed'],[1,'filling'],[1,'ready']]);
  assert.equal(filled, 'draft');
  let state;
  poster.changes.once('state', value => { state = value; });
  ctx.emit('close');
  assert.equal(state, 'closed');
  assert.equal(await poster.browserState(), 'closed');
});

