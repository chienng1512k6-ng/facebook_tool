const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const poster = require('../electron/poster');

// Opt-in: exercise installed Windows browsers, intercept every web request.
// No personal browser profile or Facebook account is used.
for (const channel of ['chrome', 'msedge']) {
  test('Offline Facebook composer in ' + channel, { skip: !process.env.FB_BROWSER_TEST }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-browser-'));
    let context;
    t.after(async () => {
      if (context) await context.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const launch = chromium.launchPersistentContext.bind(chromium);
    t.mock.method(chromium, 'launchPersistentContext', async () => {
      context = await launch(dir, { channel, headless: true, serviceWorkers: 'block' });
      await context.route('**/*', async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/groups/bad') return route.fulfill({ contentType: 'text/html', body: '<script>location.replace("https://example.invalid/")</script>' });
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          '<button aria-label="Tài khoản"></button><button onclick="document.querySelector(\'dialog\').showModal()">Bạn viết gì đi</button>' +
          '<dialog><textarea></textarea><input type="file" multiple><button onclick="document.title=\'PUBLISHED\'">Đăng</button></dialog>' });
      });
      return context;
    });
    assert.equal(await poster.openLogin(dir), 'login_required');
    await context.addCookies([{ name: 'c_user', value: 'fixture', url: 'https://www.facebook.com' }]);
    const image = path.join(dir, 'pixel.gif');
    fs.writeFileSync(image, Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64'));
    const events = [];
    await poster.runPost({ caption: 'Bài nháp', images: [image], groups: ['https://facebook.com/groups/bad','https://facebook.com/groups/123'],
      onProgress: event => events.push(event) });
    assert.deepEqual(events.map(e => e.state), ['filling', 'failed', 'filling', 'ready']);
    const pages = context.pages();
    assert.equal(await pages.find(p => p.url().includes('example.invalid')).locator('textarea').inputValue(), '');
    const draft = pages.find(p => p.url().endsWith('/123'));
    assert.equal(await draft.locator('textarea').inputValue(), 'Bài nháp');
    assert.equal(await draft.locator('input').evaluate(el => el.files[0].name), 'pixel.gif');
    assert.notEqual(await draft.title(), 'PUBLISHED');
  });
}

