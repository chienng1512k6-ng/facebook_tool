const { chromium } = require('playwright');
const { groupUrl, validateImage } = require('./validation');
const { EventEmitter } = require('node:events');
const { submitPost, postingRestricted, groupPostingRestricted } = require('./publish');
const { step, reasons, noTrace } = require('./execution-step');

const COMPOSER_HINTS = ['Write something', "What's on your mind", 'Scrivi qualcosa', 'A cosa stai pensando', 'Bạn viết gì đi', 'Bạn đang nghĩ gì'];
const changes = new EventEmitter();
let context = null;
let browserChannel;
const lease = require('./browser-lease').browserLease();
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

async function ensureBrowser(dir) {
  if (!context) {
    for (const channel of ['chrome','msedge']) {
      try {
        context = await chromium.launchPersistentContext(dir, { channel, headless: false, viewport: null, chromiumSandbox: true,
          args: ['--no-first-run', '--no-default-browser-check'] });
        browserChannel=channel;
        break;
      } catch { /* Try the next installed channel. */ }
    }
    if (!context) throw new Error('Không mở được Chrome hoặc Edge. Kiểm tra trình duyệt và profile.');
    context.on('close', () => { context = null; changes.emit('state', 'closed'); });
  }
  return context;
}

async function connect(dir) {
  await ensureBrowser(dir);
  const state = await browserState();
  if (state === 'login_required' || state === 'unknown') {
    const page = context.pages().find(p => p.url() === 'about:blank') || await context.newPage();
    await page.goto(state === 'unknown' ? 'https://www.facebook.com/' : 'https://www.facebook.com/login', { waitUntil: 'domcontentloaded' });
    await page.bringToFront();
  }
  return browserState();
}

function openLogin(dir) {
  if (!opening) {
    const release=lease.acquire('login');
    if(!release)throw new Error('Trình duyệt đang được sử dụng.');
    opening=connect(dir).finally(()=>{opening=null;release();});
  }
  return opening;
}

async function openGroup(dir, input) {
  const url = groupUrl(input);
  const release = lease.acquire('open-group');
  if (!release) throw new Error('Trình duyệt đang được sử dụng. Hãy thử lại khi tác vụ hiện tại kết thúc.');
  let page, created;
  try {
    const current = await ensureBrowser(dir);
    page = current.pages().find(tab => tab.url() === url);
    if (!page) {
      page = current.pages().find(tab => tab.url() === 'about:blank');
      if (!page) {
        page = await current.newPage();
        created = true;
      }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }
    await page.bringToFront();
  } catch {
    if (created) await page.close().catch(() => {});
    throw new Error('Không mở được nhóm trong trình duyệt của ứng dụng.');
  } finally {
    release();
  }
}

function loginRedirect(url) {
  return /^https:\/\/(?:www\.|m\.)?facebook\.com\/(?:login|checkpoint|two_step_verification|challenge)(?:[/?#]|$)/i.test(url);
}

async function fillGroup(current, url, caption, images, publishing, registerTab) {
  const trace = publishing?.trace ?? noTrace;
  const page = await step(trace, 'open_tab', 'navigation_failed', () => current.newPage());
  registerTab?.(page);
  const ensureDestination = () => {
    if (loginRedirect(page.url())) throw new Error('session_unavailable');
    let actual;
    try { actual = groupUrl(page.url()); } catch {}
    if (actual !== url) throw new Error('destination_mismatch');
  };
  const verifyIdentity = async () => {
    const actual = await require('./page-join-adapter').activePageId(page).catch(() => null);
    if (!publishing.expectedPage || actual !== publishing.expectedPage)
      throw Error('publish_identity_unverified');
  };
  await step(trace, 'verify_group', 'navigation_failed', async () => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    ensureDestination();
  });
  try {
    if (publishing) await step(trace, 'verify_identity', 'publish_identity_unverified', verifyIdentity);
    if (publishing && await postingRestricted(page)) throw Error('posting_restricted');
    if (publishing && await groupPostingRestricted(page)) throw Error('invalid_group');
    // Scope every operation to this tab; stop on a redirect or detached composer.
    const hints = new RegExp(COMPOSER_HINTS.join('|'), 'i');
    const trigger = page.getByText(hints).or(page.getByRole('button', { name: hints })).first();
    const dialogs = page.getByRole('dialog');
    const dialog = publishing ? dialogs.filter({ has: page.getByRole('textbox') }) : dialogs.first();
    await step(trace, 'find_dialog', 'composer_unverified', async () => {
      await trigger.click({ timeout: 10000 });
      await dialog.waitFor({ state: 'visible', timeout: 8000 });
      if (publishing && await dialog.getByRole('textbox').count() !== 1) throw Error('editor_unverified');
    }, async () => {
      const count = await dialog.count();
      return { dialogRole: "dialog", labelRule: "dialog_with_editor", dialogs: count,
        visibleDialogs: await dialogs.count(),
        allRoleDialogs: await page.getByRole('dialog', { includeHidden: true }).count(),
        editors: count === 1 ? await dialog.getByRole('textbox').count() : null };
    });
    await step(trace, 'fill_text', 'editor_unverified', async () => {
      ensureDestination();
      const editors = dialog.getByRole('textbox');
      if (!publishing) {
        const box = await editors.first().elementHandle({ timeout: 5000 });
        await box.fill(caption, { timeout: 5000 });
        return;
      }
      await editors.fill(caption, { timeout: 5000 });
      const actual = await editors.evaluate(el => (el.value ?? el.innerText).replace(/\r\n/g, "\n"),
        undefined, { timeout: 1200 });
      if (actual !== caption.replace(/\r\n/g, "\n")) throw Error('text_mismatch');
    });
    if (images.length) {
      await step(trace, 'attach_images', 'attachment_failed', async () => {
        for (const file of images) await validateImage(file);
        const input = await dialog.locator('input[type="file"]').first().elementHandle({ timeout: 5000 });
        ensureDestination();
        await input.setInputFiles(images);
      });
    } else trace('attach_images', 'skipped', null, { expected: 0 });
    ensureDestination();
    if (publishing) {
      return submitPost({
        page, dialog, caption, images, destination: url,
        verifyDestination: ensureDestination, ...publishing, verifyIdentity,
      });
    }
    return { state: 'ready' };
  } catch (error) {
    if (publishing && await postingRestricted(page).catch(() => false)) throw Error('posting_restricted');
    throw error;
  }
}

async function runPost({ expectedPage, caption, groups, images, onProgress, mode = "prepare", beforeSubmit, timing, trace = noTrace, registerTab }) {
  if (running) throw new Error('Đã có một lượt đang xử lý.');
  running = true;
  try {
    if (typeof caption !== 'string' || !caption.trim() || !Array.isArray(groups) || !groups.length || !Array.isArray(images))
      throw new Error('Dữ liệu bài viết không hợp lệ.');
    if (!['prepare','publish'].includes(mode) || (mode === 'publish') !== (typeof beforeSubmit === 'function')) {
      trace('adapter_mode', 'failed', 'mode_mismatch', { mode });
      throw Error('mode_mismatch');
    }
    trace('adapter_mode', 'ok', null, { mode });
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
        const result = await fillGroup(current, url, caption, images,
          mode === 'publish' ? { ...timing, beforeSubmit, trace, expectedPage } : null, registerTab);
        onProgress({ index, ...result });
      } catch (error) {
        if (reasons.has(error.message)) reason=error.message;
        onProgress({ index, state: 'failed', reason });
      }
    }
  } finally { running = false; }
}
module.exports = { openLogin, openGroup, browserState, changes, runPost, lease,
  joinAsPage(job, beforeClick, registerTab) {
    return require('./page-join-adapter').joinAsPage(context, job, beforeClick, registerTab);
  },
  async readPublishingPage(describe = false) {
    const release = lease.acquire('publish-identity');
    if (!release) throw Error('Trình duyệt đang được sử dụng.');
    try {
      const ids = new Map();
      for (const page of context?.pages() ?? []) {
        if (!/^https:\/\/(?:www\.|m\.)?facebook\.com\//i.test(page.url())) continue;
        const id = await require('./page-join-adapter').activePageId(page, true).catch(() => null);
        if (id) ids.set(id.id,id);
      }
      if (ids.size !== 1) throw Error('Không xác minh được một Page đang hoạt động trong trình duyệt của ứng dụng.');
      const identity = ids.values().next().value;
      return describe ? identity : identity.id;
    } finally { release(); }
  },
  async probeGroup(pageId,url) {
    if (typeof pageId!=='string' || !/^\d{1,24}$/.test(pageId)) throw Error('Page ID không hợp lệ.');
    const canonical=groupUrl(url);
    if (!context) throw Error('Hãy mở phiên Chrome/Edge của ứng dụng trước.');
    const release=lease.acquire('page-join-probe');
    if (!release) throw Error('Trình duyệt đang được sử dụng.');
    let tab;
    try {
      const [status,reason,diagnostic]=await require('./page-join-adapter').joinAsPage(
        context,{page_id:pageId,url:canonical},()=>false,page=>{tab=page;},8000,true);
      const result={...diagnostic,status,reason};
      console.info('[page-join-probe]',result);
      return result;
    } finally {
      await tab?.close().catch(()=>{});
      release();
    }
  },
  chromePages:()=>browserChannel==='chrome'?context?.pages()??[]:[] };
