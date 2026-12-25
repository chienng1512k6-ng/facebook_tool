const { chromium } = require('playwright');
const { groupUrl, validateImage } = require('./validation');
const { EventEmitter } = require('node:events');

const COMPOSER_HINTS = ['Write something', "What's on your mind", 'Scrivi qualcosa', 'A cosa stai pensando', 'Bạn viết gì đi', 'Bạn đang nghĩ gì'];
const changes = new EventEmitter();
let context = null;
let opening = null;
let running = false;

async function browserState() {
  const current = context;
  if (!current) return 'closed';
  // Session cookie presence is a hint, not proof the server accepts the session.
  // Never send cookies to the renderer or logs.
  try {
    const pages = current.pages();
    const checkpoint = pages.some(p => /^https:\/\/(?:www\.)?facebook\.com\/(?:checkpoint|two_step_verification|challenge)\b/i.test(p.url()));
    const cookies = await current.cookies('https://www.facebook.com');
    if (current !== context) return 'closed';
    if (checkpoint) return 'verification';
    if (!cookies.some(c => c.name === 'c_user' && c.value)) return 'login_required';
    for (const page of pages) {
      if (!/^https:\/\/(www\.)?facebook\.com\//i.test(page.url())) continue;
      // Require a signed-in UI signal as well as the session cookie.
      const account = page.locator('[role="navigation"] a[href="/me/"], [aria-label="Your profile"], [aria-label="Account"], [aria-label="Tài khoản"], [aria-label="Trang cá nhân của bạn"], [aria-label="Il tuo profilo"]');
      if (await account.first().isVisible().catch(() => false)) return 'authenticated';
    }
    return 'unknown';
  } catch { return current === context ? 'unknown' : 'closed'; }
}

async function connect(dir) {
  if (!context) {
    for (const channel of ['chrome','msedge']) {
      try {
        context = await chromium.launchPersistentContext(dir, { channel, headless: false, viewport: null, chromiumSandbox: true,
          args: ['--no-first-run', '--no-default-browser-check'] });
        break;
      } catch { /* Try the next installed channel. */ }
    }
    if (!context) throw new Error('Không mở được Chrome hoặc Edge. Kiểm tra trình duyệt và profile.');
    context.on('close', () => { context = null; changes.emit('state', 'closed'); });
  }
  const state = await browserState();
  if (state === 'login_required' || state === 'unknown') {
    const page = context.pages().find(p => p.url() === 'about:blank') || await context.newPage();
    await page.goto(state === 'unknown' ? 'https://www.facebook.com/' : 'https://www.facebook.com/login', { waitUntil: 'domcontentloaded' });
    await page.bringToFront();
  }
  return browserState();
}

function openLogin(dir) {
  if (!opening) opening = connect(dir).finally(() => { opening = null; });
  return opening;
}

function loginRedirect(url) {
  return /^https:\/\/(?:www\.|m\.)?facebook\.com\/(?:login|checkpoint|two_step_verification|challenge)(?:[/?#]|$)/i.test(url);
}

async function fillGroup(current, url, caption, images) {
  const page = await current.newPage();
  const ensureDestination = () => {
    if (loginRedirect(page.url())) throw new Error('session_unavailable');
    if (groupUrl(page.url()) !== url) throw new Error('destination');
  };
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  ensureDestination();
  // Scope every operation to this tab; stop on a redirect or detached composer.
  const hints = new RegExp(COMPOSER_HINTS.join('|'), 'i');
  const trigger = page.getByText(hints).or(page.getByRole('button', { name: hints })).first();
  await trigger.click({ timeout: 10000 });
  const dialog = page.getByRole('dialog').first();
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  const box = await dialog.getByRole('textbox').first().elementHandle({ timeout: 5000 });
  ensureDestination();
  await box.fill(caption, { timeout: 5000 });
  if (images.length) {
    for (const file of images) await validateImage(file);
    const input = await dialog.locator('input[type="file"]').first().elementHandle({ timeout: 5000 });
    ensureDestination();
    await input.setInputFiles(images);
  }
  ensureDestination();
}

async function runPost({ caption, groups, images, onProgress }) {
  if (running) throw new Error('Đã có một lượt đang xử lý.');
  running = true;
  try {
    if (typeof caption !== 'string' || !caption.trim() || !Array.isArray(groups) || !groups.length || !Array.isArray(images))
      throw new Error('Dữ liệu bài viết không hợp lệ.');
    for (const image of images) await validateImage(image);
    const current = context;
    const seen = new Set();
    for (const [index, input] of groups.entries()) {
      let reason = 'invalid_group';
      try {
        const url = groupUrl(input);
        if (seen.has(url)) throw new Error();
        seen.add(url);
        reason = 'session_unavailable';
        if (!current || context !== current || await browserState() !== 'authenticated') throw new Error();
        reason = 'fill_failed';
        onProgress({ index, state: 'filling' });
        await fillGroup(current, url, caption, images);
        onProgress({ index, state: 'ready' });
      } catch (error) {
        if (error.message==='session_unavailable') reason='session_unavailable';
        onProgress({ index, state: 'failed', reason });
      }
    }
  } finally { running = false; }
}
module.exports = { openLogin, browserState, changes, runPost };
