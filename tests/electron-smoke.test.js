const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright');

test('Electron main SQLite and native file drop', { skip: !process.env.FT_SMOKE }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-smoke-'));
  const exe = process.env.FT_PACKAGED_EXE;
  const launch = () => _electron.launch({ executablePath: exe, args: [...(exe ? [] : ['.']), '--user-data-dir=' + dir] });
  let app = await launch();
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  assert.deepEqual(await app.evaluate(({ app }) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const file = app.getPath('userData') + '/probe.db';
    let db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON; CREATE TABLE a(id INTEGER PRIMARY KEY) STRICT; CREATE TABLE b(id INTEGER REFERENCES a) STRICT');
    db.prepare('INSERT INTO a VALUES(?)').run(7);
    db.exec('BEGIN; DELETE FROM a; ROLLBACK');
    let rejected = false;
    try { db.exec('INSERT INTO b VALUES(8)'); } catch { rejected = true; }
    db.close();
    db = new DatabaseSync(file);
    const value = db.prepare('SELECT id FROM a').get().id;
    db.close();
    return [app.isPackaged, process.versions.electron, rejected, value];
  }), [!!exe, '45.8.2', true, 7]);
  const page = await app.firstWindow();
  await page.getByRole('button',{name:'Bài viết',exact:true}).click();
  await page.getByRole('button',{name:'Mở bài chưa đặt tên'}).click();
  await page.locator('textarea').first().waitFor();
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  await page.evaluate(() => document.body.appendChild(Object.assign(document.createElement('input'), {type:'file', id:'drop-fixture'})));
  const file = path.join(dir, 'dropped.png');
  fs.copyFileSync(path.resolve('icon.svg.png'), file);
  await page.locator('#drop-fixture').setInputFiles(file);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(document.querySelector('#drop-fixture').files[0]);
    document.querySelector('.photo-drop').dispatchEvent(new DragEvent('drop', { bubbles:true, cancelable:true, dataTransfer }));
  });
  await page.getByText('dropped.png', {exact:true}).first().waitFor({timeout:5000});
  await page.locator('textarea').first().fill('Nội dung còn sau khi mở lại');
  await page.waitForFunction(async () => (await window.api.loadSettings()).caption === 'Nội dung còn sau khi mở lại');
  await app.close();
  fs.unlinkSync(file);
  app = await launch();
  const reopened = await app.firstWindow();
  await reopened.getByRole('button',{name:'Bài viết',exact:true}).click();
  await reopened.getByRole('button',{name:'Mở bài chưa đặt tên'}).click();
  await reopened.getByText('dropped.png',{exact:true}).first().waitFor();
  await reopened.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0);
  assert.equal(await reopened.locator('textarea').first().inputValue(),'Nội dung còn sau khi mở lại');
  assert.equal(await reopened.evaluate(() => typeof process),'undefined');
});
