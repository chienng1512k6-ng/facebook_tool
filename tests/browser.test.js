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
        if (pathname === '/groups/join-fixture') return route.fulfill({contentType:'text/html',body:
          '<header><nav><a href="/123">Acting as Page</a></nav></header><main>' +
          '<button onclick="this.textContent=\'Request sent\'">Join Group</button></main>'});
        if (pathname === '/groups/321') return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          `<button aria-label="Account"></button><button onclick="document.querySelector('dialog').showModal()">Write something</button>
          <header><nav><a href="/123">Acting as Page</a></nav></header>
          <dialog><textarea></textarea><input type="file" multiple onchange="upload(this)">
          <div id="attachments"></div>
          <button id="submit" disabled onclick="post()">Post</button></dialog>
          <div role="alert" id="result"></div>
          <script>
            window.clicks=0;
            function upload(input) {
              const names = [...input.files].map(file => file.name);
              window.uploaded = names;
              attachments.innerHTML = '<span role="img">Preview</span>'.repeat(3) + '<button>Edit all</button>';
              document.getElementById('submit').disabled = false;
            }
            function post() {
              window.clicks++;
              document.querySelector('dialog').close();
              result.innerHTML = 'Your post was published. <a href="/groups/321/posts/654">View post</a>';
            }
          <\/script>` });
        await route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          '<button aria-label="Tài khoản"></button><button onclick="document.querySelector(\'dialog\').showModal()">Bạn viết gì đi</button>' +
          '<dialog><textarea></textarea><input type="file" multiple><button onclick="document.title=\'PUBLISHED\'">Đăng</button></dialog>' });
      });
      return context;
    });
    assert.equal(await poster.openLogin(dir), 'login_required');
    await context.addCookies([{ name: 'c_user', value: 'fixture', url: 'https://www.facebook.com' }]);
    const release = poster.lease.acquire('collector');
    await assert.rejects(poster.openGroup(dir, 'https://facebook.com/groups/navigation'), /đang được sử dụng/);
    release();
    await assert.rejects(poster.openGroup(dir, 'https://example.invalid/groups/navigation'));
    await poster.openGroup(dir, 'https://facebook.com/groups/navigation/?ref=fixture');
    await poster.openGroup(dir, 'https://www.facebook.com/groups/navigation');
    assert.equal(context.pages().filter(page => page.url() === 'https://www.facebook.com/groups/navigation').length, 1);
    assert.equal(poster.lease.owner, null);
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
    const snapshot = Array.from({ length: 16 }, (_, index) => path.join(dir, `photo-${index}.gif`));
    for (const file of snapshot) fs.copyFileSync(image, file);
    const { workspaceService } = require('../electron/storage/service');
    const { pageJoinWorker } = require('../electron/page-join-worker');
    const ws = workspaceService(dir);
    try {
      const group = ws.directory.upsert({label:'Join fixture',url:'https://facebook.com/groups/join-fixture',folder:''});
      const batch = ws.browserJobs.create('123',[group]);
      await pageJoinWorker(ws.browserJobs,poster).kick();
      assert.equal(ws.browserJobs.targets(batch.id,0)[0].status,'requested');
      assert.equal(context.pages().some(page => page.url().endsWith('/join-fixture')),false);
    } finally { ws.close(); }
    const publishing = [];
    let submitCount = 0;
    await poster.runPost({
      caption: 'Snapshot', images: snapshot, groups: ['https://facebook.com/groups/321'],
      mode: 'publish', expectedPage: '123',
      beforeSubmit: () => { submitCount++; return 'send'; },
      onProgress: event => publishing.push(event),
    });
    const mismatched = [];
    await poster.runPost({
      caption:'Changed identity fixture',images:[],groups:['https://facebook.com/groups/321'],
      mode:'publish',expectedPage:'999',beforeSubmit:()=>assert.fail('Wrong Page submitted'),
      onProgress:event=>mismatched.push(event),
    });
    assert.equal(mismatched.at(-1).reason,'publish_identity_unverified');
    assert.equal(submitCount, 1);
    assert.deepEqual(publishing.at(-1), {
      index: 0, state: 'submit_clicked',
    });
    const sent = context.pages().find(p => p.url().endsWith('/321'));
    assert.deepEqual(await sent.evaluate(() => [window.clicks, window.uploaded]),
      [1, snapshot.map((file) => path.basename(file))]);
  });
}

