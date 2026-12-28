const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { _electron } = require("playwright");

async function desktop(t, fixture, scale = 1, beforeLaunch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-ui-"));
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    typeof fixture === "string" ? fixture : JSON.stringify(fixture),
  );
  if (beforeLaunch) await beforeLaunch(dir);
  const app = await _electron.launch({
    args: [
      ".",
      "--user-data-dir=" + dir,
      "--force-device-scale-factor=" + scale,
    ],
  });
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  const nav = (name) =>
    page
      .getByRole("navigation")
      .getByRole("button", { name, exact: true })
      .click();
  return { page, app, nav };
}
const editor = (page) =>
  page.getByRole("button", { name: "Mở bài chưa đặt tên" }).click();
const empty = { caption: "", groups: [], folders: [], templates: [] };
const opts = { skip: !process.env.FT_SMOKE };

test("Large queue filters 3500 targets and renders one page at 150% Electron scale", opts, async (t) => {
  const {page,app,nav} = await desktop(t, {
    ...empty, caption:"Queue viewport fixture",
    groups:Array.from({length:3500},(_,i)=>({
      id:"g"+i,label:"Đích kiểm thử "+i,url:"https://facebook.com/groups/view-"+i,enabled:true,
    })),
  },1.5);
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1024,768));
  await page.evaluate(async () => {
    const api=window.api;
    const post=(await api.listPosts()).find(row=>row.is_current);
    await api.runPost(post.id,false,"prepare");
  });
  await nav("Hàng đợi");
  const started = performance.now();
  await page.getByRole("button",{name:"Chi tiết",exact:true}).click();
  const search=page.getByLabel("Tìm nhóm trong lượt");
  await search.waitFor();
  const rows=page.getByRole("button",{name:/^Mở Đích kiểm thử/});
  assert.equal(await rows.count(),50);
  await page.getByRole("button",{name:"Trang sau",exact:true}).click();
  assert.equal(await rows.count(),50);
  await search.fill("Đích kiểm thử 3499");
  await page.getByRole("button",{name:"Mở Đích kiểm thử 3499",exact:true}).waitFor();
  assert.equal(await rows.count(),1);
  t.diagnostic(JSON.stringify({targets:3500,maxRendered:50,detailPagingAndFilterMs:Math.round(performance.now()-started)}));
});
test("Bulk picker saves 3000 filtered groups, keeps scope across pages, and restores only selected archived groups", opts, async (t) => {
  const { page, nav } = await desktop(t, {
    ...empty,
    folders: [{ id: "bulk", name: "Nhóm thử", color: "#2563eb" }],
    groups: Array.from({ length: 3061 }, (_, i) => ({
      id: "bulk-" + i, label: "Mục " + i, folder: i < 3000 ? "bulk" : "",
      enabled: i === 3000, url: "https://facebook.com/groups/bulk-" + i,
    })),
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await nav("Nhóm Facebook");
  await page.getByText(/3\.061 kết quả/).waitFor();
  const original = await page.evaluate(async () => {
    const api = window.api;
    const draft = (await api.listPosts())[0].id;
    await api.savePost(await api.createPost(), { title: "Bản mới chọn nhóm" });
    await api.batchGroups({ kind: "archive", ids: Array.from({ length: 60 }, (_, i) => "bulk-" + (3001 + i)) });
    return draft;
  });
  await page.reload();
  await nav("Bài viết");
  await button("Mở Bản mới chọn nhóm").click();
  await button("Chọn nhóm").click();
  const picker = page.getByRole("dialog");
  await picker.getByLabel("Lọc theo danh mục").selectOption("bulk");
  await picker.getByText(/1 nhóm đã chọn ngoài bộ lọc/).waitFor();
  await picker.getByLabel("Mục 0", { exact: false }).check();
  const allPage = picker.getByRole("checkbox", { name: "Chọn tất cả trên trang" });
  assert.equal(await allPage.evaluate((el) => el.indeterminate), true);
  await allPage.click();
  await button("Đã chọn (51)").waitFor();
  await picker.getByRole("button", { name: "Trang sau" }).click();
  await picker.getByText(/Trang 2\//).waitFor();
  await button("Đã chọn (51)").waitFor();
  await picker.getByRole("button", { name: /Chọn toàn bộ kết quả đang lọc.*3[.\s]?000/ }).click();
  await button("Đã chọn (3001)").waitFor();
  await picker.getByLabel("Lọc theo danh mục").selectOption("");
  await picker.getByText(/3000 nhóm đã chọn ngoài bộ lọc/).waitFor();
  await picker.getByLabel("Lọc theo danh mục").selectOption("bulk");
  await button("Bỏ chọn tất cả (mọi trang)").click();
  await button("Đã chọn (0)").waitFor();
  await picker.getByRole("button", { name: /Chọn toàn bộ kết quả đang lọc.*3[.\s]?000/ }).click();
  await button("Xác nhận lựa chọn (3000)").click();
  await page.waitForFunction(async () => {
    const api = window.api;
    return (await api.getPost((await api.listPosts()).find((p) => p.is_current).id)).groups.length === 3000;
  });
  const current = await page.evaluate(async () => (await window.api.listPosts()).find((p) => p.is_current).id);
  assert.notEqual(current, original);
  await nav("Nhóm Facebook");
  await page.evaluate(() => window.api.batchGroups({ kind: "archive", ids: ["bulk-0"] }));
  await nav("Bài viết");
  await button("Mở Bản mới chọn nhóm").click();
  await page.getByText(/Mục 0 đã lưu trữ và sẽ được bỏ qua/).waitFor();
  await nav("Nhóm Facebook");
  await button("Thao tác danh bạ").click();
  await button("Nhóm đã lưu trữ").click();
  await page.getByRole("checkbox", { name: "Đánh dấu Mục 0", exact: true }).check();
  await button("Trang sau").click();
  await page.getByText(/Trang 2\//).waitFor();
  await page.getByRole("checkbox", { name: "Chọn tất cả trên trang" }).click();
  await button("Khôi phục nhóm đã chọn (12)").click();
  await page.getByText("Đã khôi phục 12/12 nhóm.", { exact: true }).waitFor();
  await page.getByText(/49 kết quả/).waitFor();
  const state = await page.evaluate(async ({ original, current }) => {
    const api = window.api;
    return { original: (await api.getPost(original)).groups.map((g) => g.id),
      selectedIds: (await api.groupPage({ query: "bulk-" })).rows.filter((g) => g.enabled).map((g) => g.id),
      restored: (await api.getPost(current)).groups.find((g) => g.id === "bulk-0"),
      defaultGroup: (await api.groupPage({ query: "/bulk-3000" })).rows[0],
    };
  }, { original, current });
  assert.deepEqual(state.original, ["bulk-3000"]);
  assert.deepEqual(state.selectedIds, []);
  assert.equal(state.restored.archived_at, null);
  assert.equal(state.defaultGroup.enabled, true);
});

test(
  "Eight pages, responsive layout, workspace edits and keyboard navigation",
  opts,
  async (t) => {
    const { page, app, nav } = await desktop(t, {
      ...empty,
      caption: "Cuối tuần này, chúng ta cùng chia sẻ những góc phố yêu thích.",
      folders: [
        { id: "c", name: "Cộng đồng", short: "Cộng đồng", color: "#2563eb" },
      ],
      groups: [
        "Góc phố Hà Nội",
        "Cộng đồng yêu nhiếp ảnh",
        "Chuyện cuối tuần",
      ].map((label, i) => ({
        id: "g" + i,
        label,
        folder: "c",
        enabled: i !== 2,
        url: "https://facebook.com/groups/test" + i,
      })),
      templates: [
        {
          name: "Chia sẻ câu chuyện",
          body: "Chia sẻ một câu chuyện thú vị cùng cộng đồng.",
        },
        {
          name: "Giới thiệu sự kiện",
          body: "Thời gian, địa điểm và thông tin tham gia.",
        },
        {
          name: "Thảo luận cuối tuần",
          body: "Bạn muốn thảo luận chủ đề nào tuần này?",
        },
      ],
    });
    const pages = [
      "Tổng quan",
      "Nhóm Facebook",
      "Bài viết",
      "Mẫu nội dung",
      "Lịch đăng bài",
      "Hàng đợi",
      "Lịch sử",
      "Cài đặt",
    ];
    for (const [width, height] of [
      [800, 560],
      [1024, 768],
      [1366, 768],
      [1920, 1080],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
      for (const [index, name] of pages.entries()) {
        await nav(name);
        await page
          .getByRole("heading", { name, exact: true, level: 1 })
          .waitFor();
        assert.ok(
          await page.evaluate(() =>
            [document.documentElement, document.querySelector("main")].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
          name + " " + width,
        );
        if (width === 1366 && process.env.FT_SCREENSHOTS) {
          fs.mkdirSync(process.env.FT_SCREENSHOTS, { recursive: true });
          await page.screenshot({
            path: path.join(process.env.FT_SCREENSHOTS, index + 1 + ".png"),
          });
        }
      }
    }
    await nav("Bài viết");
    await editor(page);
    await page.getByLabel("Nội dung bài viết").fill("Bản nháp kiểm thử");
    await nav("Nhóm Facebook");
    await page.getByLabel("Tìm tên hoặc URL nhóm").fill("không có nhóm này");
    await page.getByText("Không tìm thấy nhóm").waitFor();
    await page.getByRole("button", { name: "Thêm nhóm", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await nav("Bài viết");
    await editor(page);
    assert.equal(
      await page.getByLabel("Nội dung bài viết").inputValue(),
      "Bản nháp kiểm thử",
    );
    await page.getByRole("button", { name: "Xem trước", exact: true }).click();
    await page.getByRole("dialog").getByText("Bản nháp kiểm thử").waitFor();
    await page.keyboard.press("Escape");
    await page.getByText("Chưa kết nối", { exact: true }).first().waitFor();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send(
        "browser:state",
        "verification",
      ),
    );
    await page.getByText("Cần xác minh", { exact: true }).first().waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Chỉ chuẩn bị" })
        .isDisabled(),
      true,
    );
  },
);
test("Empty workspace and corrupt JSON at 125% scaling", opts, async (t) => {
  const ok = await desktop(t, empty, 1.25);
  await ok.page.getByText("Chưa có nhóm Facebook", { exact: true }).waitFor();
  await ok.nav("Mẫu nội dung");
  await ok.page.getByText("Không có mẫu phù hợp").waitFor();
  const bad = await desktop(t, "{");
  await bad.page.getByText("Không thể tải không gian làm việc").waitFor();
  await bad.page.getByRole("button", { name: "Thử lại" }).click();
  await bad.page.getByRole("button", { name: "Thử lại" }).waitFor();
});
test("Image order and removal through editor controls", opts, async (t) => {
  const { page, nav } = await desktop(t, empty);
  await nav("Bài viết");
  await editor(page);
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "ft-pics-"));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const first = path.join(source, "một.png"),
    second = path.join(source, "hai.gif");
  fs.copyFileSync(path.resolve("icon.svg.png"), first);
  fs.writeFileSync(
    second,
    Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
  );
  await page.evaluate(() =>
    document.body.appendChild(
      Object.assign(document.createElement("input"), {
        type: "file",
        multiple: true,
        id: "fixture",
      }),
    ),
  );
  await page.locator("#fixture").setInputFiles([first, second]);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    for (const f of document.querySelector("#fixture").files)
      dataTransfer.items.add(f);
    document.querySelector(".photo-drop").dispatchEvent(
      new DragEvent("drop", {
        dataTransfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.getByRole("button", { name: "Đưa lên hai.gif" }).click();
  await page.waitForFunction(
    () => document.querySelector(".photo strong")?.textContent === "hai.gif",
  );
  await page.getByRole("button", { name: "Xóa một.png" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".photo").length === 1,
  );
  assert.deepEqual(
    await page.evaluate(async () =>
      (
        await window.api.listImages(
          (await window.api.listPosts()).find((p) => p.is_current).id,
        )
      ).map((p) => p.name),
    ),
    ["hai.gif"],
  );
});

test(
  "Library, canonical groups, category, templates and structured run progress",
  opts,
  async (t) => {
    const { app, page, nav } = await desktop(t, empty);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await nav("Nhóm Facebook");
    await button("Thao tác danh bạ").click();
    await button("Danh mục").click();
    await button("Thêm danh mục").click();
    await page.getByLabel("Tên danh mục").fill("Tin tức");
    await button("Lưu thay đổi").click();
    await button("Thêm nhóm").click();
    await page.getByLabel("Tên nhóm").fill("Nhóm A");
    await page
      .getByLabel("URL nhóm Facebook")
      .fill("https://m.facebook.com/groups/offline/?ref=test");
    await page
      .getByRole("dialog")
      .getByLabel("Danh mục", { exact: true })
      .selectOption({ label: "Tin tức" });
    await button("Lưu thay đổi").click();
    await button("https://www.facebook.com/groups/offline").waitFor();
    await button("Thêm nhóm").click();
    await page.getByLabel("Tên nhóm").fill("Trùng");
    await page
      .getByLabel("URL nhóm Facebook")
      .fill("https://facebook.com/groups/offline");
    await button("Lưu thay đổi").click();
    await page
      .getByRole("alert")
      .getByText("Nhóm Facebook này đã tồn tại.")
      .waitFor();
    await button("Đóng thông báo").click();
    await page.keyboard.press("Escape");
    await nav("Mẫu nội dung");
    await button("Thêm mẫu").click();
    await page.getByLabel("Tên mẫu").fill("Bản tin");
    await page.getByLabel("Nội dung mẫu").fill("Nội dung ban đầu");
    await button("Lưu mẫu").click();
    await button("Áp dụng vào bản đang soạn").click();
    assert.equal(
      await page.getByLabel("Nội dung bài viết").inputValue(),
      "Nội dung ban đầu",
    );
    await nav("Mẫu nội dung");
    const original = await page.evaluate(
      async () => (await window.api.loadSettings()).templates[0].id,
    );
    await button("Thao tác mẫu Bản tin").focus();
    await page.keyboard.press("Enter");
    await button("Sửa").waitFor();
    await page.keyboard.press("Escape");
    await button("Sửa").waitFor({ state: "hidden" });
    await button("Thao tác mẫu Bản tin").click();
    await button("Sửa").click();
    await page.getByLabel("Nội dung mẫu").fill("Nội dung mới");
    await button("Lưu mẫu").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByText("Nội dung mới", { exact: true }).waitFor();
    const model = await page.evaluate(() => window.api.loadSettings());
    assert.equal(model.templates[0].id, original);
    assert.equal(model.caption, "Nội dung ban đầu");
    // Replace handlers only in this isolated test process. Never launch Facebook.
    await app.evaluate(({ app, ipcMain, BrowserWindow }) => {
      ipcMain.removeHandler("browser:get");
      ipcMain.handle("browser:get", () => "authenticated");
      BrowserWindow.getAllWindows()[0].webContents.send(
        "browser:state",
        "authenticated",
      );
      const requireLocal = process
        .getBuiltinModule("node:module")
        .createRequire(app.getAppPath() + "/package.json");
      const poster = requireLocal("./electron/poster.js");
      poster.browserState = async () => "authenticated";
      poster.runPost = async ({ onProgress }) =>
        onProgress({ index: 0, state: "failed", reason: "fill_failed" });
    });
    await nav("Bài viết");
    await editor(page);
    await button("Chọn nhóm").click();
    await page
      .getByRole("dialog")
      .getByLabel("Nhóm A", { exact: false })
      .check();
    await button("Xác nhận lựa chọn (1)").click();
    await button("Chỉ chuẩn bị").click();
    await page.getByText("Thất bại", { exact: true }).first().waitFor();
    await page
      .getByText("Không điền được bài. Kiểm tra tab Facebook.")
      .first()
      .waitFor();
    await nav("Nhóm Facebook");
    await button("Lưu trữ Nhóm A").click();
    await button("Xác nhận").click();
    await page.getByText("Chưa có nhóm Facebook", { exact: true }).waitFor();
    await nav("Mẫu nội dung");
    await button("Thao tác mẫu Bản tin").click();
    await button("Xóa Bản tin").click();
    await button("Xóa mẫu").click();
    await page.getByText("Không có mẫu phù hợp").waitFor();
  },
);

test(
  "Multiple posts: delayed autosave, filter, archive/restore and actual run IPC payload",
  opts,
  async (t) => {
    const fixture = {
      ...empty,
      groups: [
        {
          id: "g1",
          label: "Nhóm hoạt động",
          url: "https://facebook.com/groups/test1",
          enabled: true,
        },
        {
          id: "g2",
          label: "Nhóm để lưu trữ",
          url: "https://facebook.com/groups/test2",
          enabled: true,
        },
      ],
      templates: [
        { name: "Tin thử", body: "Nội dung mẫu", category: "Bản tin" },
      ],
    };
    const { app, page, nav } = await desktop(t, fixture);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
    );
    const shot = async (name) => {
      if (!process.env.FT_PHASE4_SHOTS) return;
      fs.mkdirSync(process.env.FT_PHASE4_SHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(process.env.FT_PHASE4_SHOTS, name + ".png"),
      });
    };
    await nav("Bài viết");
    await editor(page);
    await app.evaluate(({ ipcMain }) => {
      const handler = ipcMain._invokeHandlers.get("posts:save");
      ipcMain.removeHandler("posts:save");
      ipcMain.handle("posts:save", async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return handler(...args);
      });
    });
    await page.getByLabel("Tên bài viết").fill("Bài A");
    await page.getByLabel("Nội dung bài viết").fill("Bản A không bị ghi đè");
    await button("Về danh sách").click();
    await button("Tạo bài viết").click();
    await page.getByLabel("Tên bài viết").fill("Bài B");
    await page.getByLabel("Nội dung bài viết").fill("Dữ liệu chính xác của B");
    const id = await page.evaluate(
      async () => (await window.api.listPosts()).find((p) => p.is_current).id,
    );
    await page.waitForFunction(
      async (id) =>
        (await window.api.getPost(id)).body === "Dữ liệu chính xác của B",
      id,
    );
    await button("Chọn nhóm").click();
    await page
      .getByRole("dialog")
      .getByLabel("Nhóm để lưu trữ", { exact: false })
      .uncheck();
    await button("Xác nhận lựa chọn (1)").click();
    await nav("Nhóm Facebook");
    await button("Lưu trữ Nhóm để lưu trữ").click();
    await button("Xác nhận").click();
    await button("Thao tác danh bạ").click();
    await button("Nhóm đã lưu trữ").click();
    await button("Khôi phục").waitFor();
    await shot("nhom-luu-tru");
    await nav("Mẫu nội dung");
    await page.getByLabel("Lọc danh mục mẫu").selectOption("Bản tin");
    await shot("mau-noi-dung");
    await nav("Bài viết");
    await page.getByLabel("Sắp xếp bài").selectOption("old");
    await shot("danh-sach-bai");
    await page.getByLabel("Tìm tên hoặc nội dung bài").fill("không bị ghi đè");
    assert.equal(await page.locator("tbody tr").count(), 1);
    await button("Mở Bài A").click();
    await page.getByText(/đã lưu trữ và sẽ được bỏ qua/).waitFor();
    assert.equal(
      await page.getByLabel("Nội dung bài viết").inputValue(),
      "Bản A không bị ghi đè",
    );

    await page.evaluate(() =>
      document.body.appendChild(
        Object.assign(document.createElement("input"), {
          id: "run-image",
          type: "file",
        }),
      ),
    );
    await page
      .locator("#run-image")
      .setInputFiles(path.resolve("icon.svg.png"));
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(document.querySelector("#run-image").files[0]);
      document.querySelector(".photo-drop").dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    });
    await page.getByText("icon.svg.png", { exact: true }).waitFor();
    for (const [width, height] of [
      [1024, 768],
      [1366, 768],
      [1920, 1080],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector("main").scrollWidth <=
            document.querySelector("main").clientWidth + 1,
        ),
      );
      if (width === 1366) await shot("soan-bai");
    }
    await app.evaluate(async ({ app, ipcMain, BrowserWindow }, real) => {
      const requireLocal = process
        .getBuiltinModule("node:module")
        .createRequire(app.getAppPath() + "/package.json");
      const poster = requireLocal("./electron/poster.js");
      if (real) {
        const { chromium } = requireLocal("playwright");
        const launch = chromium.launchPersistentContext.bind(chromium);
        chromium.launchPersistentContext = async (dir) => {
          const context = await launch(dir, {
            channel: "chrome",
            headless: true,
            serviceWorkers: "block",
          });
          globalThis.offlineBrowser = context;
          await context.route("**/*", (route) =>
            route.fulfill({
              contentType: "text/html; charset=utf-8",
              body: `<button aria-label="Tài khoản"></button><button onclick="document.querySelector('dialog').showModal()">Bạn viết gì đi</button><dialog><textarea></textarea><input type="file" multiple><button onclick="document.title='PUBLISHED'">Đăng</button></dialog>`,
            }),
          );
          return context;
        };
        await poster.openLogin(app.getPath("userData") + "/offline-chrome");
        await globalThis.offlineBrowser.addCookies([
          { name: "c_user", value: "fixture", url: "https://www.facebook.com" },
        ]);
      }
      if (!real) poster.browserState = async () => "authenticated";
      const run = poster.runPost;
      poster.runPost = async (payload) => {
        globalThis.testPayload = {
          caption: payload.caption,
          groups: payload.groups,
          images: payload.images,
        };
        if (real) await run(payload);
        else payload.onProgress({ index: 0, state: "ready" });
      };
      ipcMain.removeHandler("browser:get");
      ipcMain.handle("browser:get", () => "authenticated");
      BrowserWindow.getAllWindows()[0].webContents.send(
        "browser:state",
        "authenticated",
      );
    }, !!process.env.FB_BROWSER_TEST);
    await button("Chỉ chuẩn bị").click();
    await button("Chuẩn bị cho nhóm còn lại").click();
    await page.getByText("Đã chuẩn bị", { exact: true }).waitFor();
    const capture = async (name) => {
      if (!process.env.FT_PHASE5_SHOTS) return;
      fs.mkdirSync(process.env.FT_PHASE5_SHOTS, { recursive: true });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
      );
      await page.screenshot({
        path: path.join(process.env.FT_PHASE5_SHOTS, name + ".png"),
      });
    };
    await capture("chi-tiet-luot");
    await nav("Lịch sử");
    await page.getByLabel("Tìm tên bài hoặc nhóm").fill("Nhóm hoạt động");
    await page.getByLabel("Trạng thái lượt").selectOption("completed");
    await button("Chi tiết").click();
    await button("Xác nhận tôi đã đăng").click();
    await button("Xác nhận đã đăng").click();
    await page
      .getByText("Đã đăng — người dùng xác nhận", { exact: true })
      .waitFor();
    await capture("lich-su");
    const sent = await app.evaluate(() => globalThis.testPayload);
    assert.equal(sent.caption, "Bản A không bị ghi đè");
    assert.deepEqual(sent.groups, ["https://www.facebook.com/groups/test1"]);
    assert.equal(sent.images.length, 1);
    if (process.env.FB_BROWSER_TEST) {
      assert.deepEqual(
        await app.evaluate(async () => {
          const browser = globalThis.offlineBrowser;
          try {
            const tab = browser
              .pages()
              .find((p) => p.url().endsWith("/groups/test1"));
            return [
              await tab.locator("textarea").inputValue(),
              await tab.locator("input").evaluate((el) => el.files.length),
              await tab.title(),
            ];
          } finally {
            await browser.close();
          }
        }),
        ["Bản A không bị ghi đè", 1, ""],
      );
    }
    await nav("Bài viết");
    const row = page.getByRole("row").filter({ hasText: "Bài A" });
    await button("Thao tác bài Bài A").click();
    await row.getByRole("button", { name: "Lưu trữ", exact: true }).click();
    await button("Xác nhận lưu trữ").click();
    await page.getByLabel("Trạng thái bài").selectOption("archived");
    await button("Khôi phục").click();
    await page.getByLabel("Trạng thái bài").selectOption("draft");
    await button("Mở Bài A").waitFor();
  },
);

test(
  "Schedule form, list, month and dashboard through Electron IPC",
  opts,
  async (t) => {
    const { page, app, nav } = await desktop(t, {
      ...empty,
      caption: "Nội dung cho lịch kiểm thử",
      groups: [
        {
          id: "g",
          label: "Nhóm thử nghiệm",
          url: "https://facebook.com/groups/calendar",
        },
      ],
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    async function shot(name) {
      if (!process.env.FT_PHASE6_SHOTS) return;
      fs.mkdirSync(process.env.FT_PHASE6_SHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(process.env.FT_PHASE6_SHOTS, name + ".png"),
      });
    }
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
    );
    await nav("Bài viết");
    await editor(page);
    await page.getByLabel("Tên bài viết").fill("Bản tin cuối tuần");
    await button("Lên lịch đăng").click();
    const modal = page.getByRole("dialog");
    await modal
      .getByText("Nội dung cho lịch kiểm thử", { exact: true })
      .waitFor();
    const date = await modal.getByLabel("Ngày thực hiện").inputValue();
    await shot("tao-lich");
    await button("Lưu lịch").click();
    await page
      .getByRole("heading", { name: "Lịch đăng bài", level: 1 })
      .waitFor();
    await button("Chi tiết").waitFor();
    await page
      .getByText("Nội dung cho lịch kiểm thử", { exact: true })
      .waitFor();
    await shot("danh-sach-lich");
    await button("Chỉnh sửa lịch").click();
    await modal.getByLabel("Nội dung lịch").fill("Nội dung riêng của lịch");
    await modal.getByLabel("Chế độ khi đến hạn").selectOption("publish");
    await app.evaluate(({app,dialog}) => {
      const local = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/package.json");
      local("./electron/poster").readPublishingPage = async () => "123";
      dialog.showMessageBox = async () => ({response:1});
    });
    await button("Lưu lịch đăng lên 1 nhóm").click();
    await page.getByText("Nội dung riêng của lịch", { exact: true }).waitFor();
    await page.getByText("Chế độ: Đăng lên Facebook", { exact: true }).waitFor();
    await button("Lịch tháng").click();
    await button("Tháng sau").click();
    await button("Tháng trước").click();
    // If the initial time crossed into the next month, navigate to that month explicitly.
    const day = page.getByRole("button", {
      name: "Ngày " + date.split("-").reverse().join("/") + " · 1 lịch",
    });
    if (!(await day.count())) await button("Tháng sau").click();
    await day.click();
    await button("Chi tiết").waitFor();
    for (const [width, height] of [
      [1024, 768],
      [1366, 768],
      [1920, 1080],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()[0].setContentSize(...size),
        [width, height],
      );
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector("main").scrollWidth <=
            document.querySelector("main").clientWidth + 1,
        ),
      );
      if (width === 1366) await shot("lich-thang");
    }
    await nav("Tổng quan");
    await page.getByLabel("Khoảng thống kê").selectOption("30");
    await page.waitForFunction(
      () => document.querySelectorAll(".activity-day").length === 30,
    );
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
    );
    await shot("dashboard");
    await nav("Lịch đăng bài");
    await button("Hủy lịch").click();
    await button("Xác nhận hủy lịch").click();
    await page
      .locator(".badge")
      .getByText("Đã hủy", { exact: true })
      .first()
      .waitFor();
    assert.equal(
      await page.evaluate(
        async () => (await window.api.listSchedules())[0].status,
      ),
      "cancelled",
    );
    assert.equal(
      await page.evaluate(
        async () => (await window.api.listHistory({})).length,
      ),
      0,
    );
  },
);

test(
  "Real startup marks overdue schedule missed and explicit dispatch pauses without Facebook",
  opts,
  async (t) => {
    const { openWorkspace } = require("../electron/storage/connection");
    const { saveSchedule } = require("../electron/storage/snapshots");
    const { page, nav } = await desktop(
      t,
      {
        ...empty,
        caption: "Lịch cũ",
        groups: [
          {
            id: "g",
            label: "Nhóm thử",
            url: "https://facebook.com/groups/missed",
          },
        ],
      },
      1,
      (dir) => {
        const db = openWorkspace(dir);
        try {
          const now = Date.now();
          saveSchedule(
            db,
            {
              postId: db.prepare("SELECT id FROM posts").get().id,
              groupIds: ["g"],
              dueAt: now - 1000,
            },
            now - 3000,
          );
        } finally {
          db.close();
        }
      },
    );
    await page
      .getByRole("heading", { name: "Tổng quan", exact: true, level: 1 })
      .waitFor();
    assert.equal(
      await page.evaluate(
        async () => (await window.api.listHistory({})).length,
      ),
      0,
    );
    await nav("Lịch đăng bài");
    await page.getByRole("button", { name: "Chi tiết", exact: true }).click();
    await page.getByText("Lịch cũ", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Chuẩn bị ngay", exact: true })
      .click();
    await page.getByRole("button", {name:"Xác nhận chạy lịch",exact:true}).click();
    await page
      .getByRole("heading", { name: "Hàng đợi", exact: true, level: 1 })
      .waitFor();
    await page
      .getByText("Phiên Facebook không khả dụng.", { exact: false })
      .first()
      .waitFor();
    const snapshot = await page.evaluate(async () => ({
      schedules: await window.api.listSchedules(),
      history: await window.api.listHistory({}),
    }));
    assert.equal(snapshot.schedules[0].status, "dispatched");
    assert.equal(snapshot.history.length, 1);
    assert.equal(snapshot.history[0].status, "paused");
    await assert.rejects(
      page.evaluate(
        (id) => window.api.prepareMissed(id),
        snapshot.schedules[0].id,
      ),
    );
    assert.equal(
      await page.evaluate(
        async () => (await window.api.listHistory({})).length,
      ),
      1,
    );
  },
);

test(
  "Large group directory: import, browse, select across pages and assign category",
  opts,
  async (t) => {
    const { page, app, nav } = await desktop(t, {
      ...empty,
      caption: "Bản soạn",
      folders: [{ id: "recent", name: "Cộng đồng", color: "#2563eb" }],
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await nav("Nhóm Facebook");
    await button("Thao tác danh bạ").click();
    await button("Nhập nhóm Facebook").click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Hoặc dán mỗi URL nhóm trên một dòng")
      .fill(
        "https://facebook.com/groups/fixture\nhttps://m.facebook.com/groups/fixture?ref=1\nhttps://example.org/groups/not-facebook",
      );
    await button("Xem trước URL").click();
    await dialog.getByText("Xem trước dữ liệu", { exact: true }).waitFor();
    const shot = async (name) => {
      if (!process.env.FT_PHASE65_SHOTS) return;
      fs.mkdirSync(process.env.FT_PHASE65_SHOTS, { recursive: true });
      await page.screenshot({
        path: path.join(process.env.FT_PHASE65_SHOTS, name + ".png"),
      });
    };
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
    );
    await shot("nhap-nhom");
    await button("Xác nhận nhập").click();
    await dialog.getByText("Kết quả nhập", { exact: true }).waitFor();
    await button("Đóng").click();
    const outcome = await page.evaluate(async () => {
      const urls = Array.from(
        { length: 10000 },
        (_, i) => "https://facebook.com/groups/demo-" + i,
      ).join("\n");
      const before = performance.now();
      const preview = await window.api.previewGroupUrls(urls);
      const midpoint = performance.now();
      let beats = 0;
      const timer = setInterval(() => beats++, 10);
      const result = await window.api
        .commitGroupImport(preview.token)
        .finally(() => clearInterval(timer));
      return {
        new: result.counts.new,
        previewMs: midpoint - before,
        commitMs: performance.now() - midpoint,
        rendererTicks: beats,
      };
    });
    assert.equal(outcome.new, 10000);
    assert.ok(outcome.rendererTicks > 0);
    t.diagnostic(JSON.stringify(outcome));
    await nav("Tổng quan");
    await nav("Nhóm Facebook");
    await page.getByText(/10\.001 kết quả/).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 50);
    await page
      .getByLabel("Đánh dấu https://www.facebook.com/groups/demo-0", {
        exact: true,
      })
      .check();
    await button("Trang sau").click();
    await page.getByText(/Trang 2\//).waitFor();
    await page
      .getByLabel("Đánh dấu https://www.facebook.com/groups/demo-49", {
        exact: true,
      })
      .check();
    await page
      .getByText("Đã chọn 2 nhóm để thao tác", { exact: true })
      .waitFor();
    await button("Phân loại").click();
    await page.getByLabel("Danh mục mới").selectOption("recent");
    await button("Áp dụng danh mục").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByLabel("Lọc theo danh mục").selectOption("recent");
    await page.getByText(/2 kết quả/).waitFor();
    await shot("quan-ly-nhom");
    await nav("Bài viết");
    await editor(page);
    await button("Chọn nhóm").click();
    const picker = page.getByRole("dialog");
    await picker
      .getByLabel("https://www.facebook.com/groups/demo-0", { exact: false })
      .check();
    await picker
      .getByRole("button", { name: "Trang sau", exact: true })
      .click();
    await picker.getByText(/Trang 2\//).waitFor();
    await picker
      .getByLabel("https://www.facebook.com/groups/demo-49", { exact: false })
      .check();
    await button("Đã chọn (2)").click();
    await shot("chon-nhom");
    await button("Xác nhận lựa chọn (2)").click();
    await page.waitForFunction(async () => {
      const post = (await window.api.listPosts()).find((p) => p.is_current);
      return (await window.api.getPost(post.id)).groups.length === 2;
    });
  },
);
