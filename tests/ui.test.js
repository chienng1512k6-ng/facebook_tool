const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { _electron } = require("playwright");

async function desktop(t, fixture, scale = 1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-ui-"));
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    typeof fixture === "string" ? fixture : JSON.stringify(fixture),
  );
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
        .getByRole("button", { name: "Chuẩn bị bài viết" })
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
    await button("Áp dụng →").click();
    assert.equal(
      await page.getByLabel("Nội dung bài viết").inputValue(),
      "Nội dung ban đầu",
    );
    await nav("Mẫu nội dung");
    const original = await page.evaluate(
      async () => (await window.api.loadSettings()).templates[0].id,
    );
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
    await page.getByLabel("Nhóm A", { exact: true }).check();
    await button("Chuẩn bị bài viết").click();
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
    await page.getByLabel("Nhóm để lưu trữ", { exact: true }).uncheck();
    await nav("Nhóm Facebook");
    await button("Lưu trữ Nhóm để lưu trữ").click();
    await button("Xác nhận").click();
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
    await button("Chuẩn bị bài viết").click();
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
      .getByText("Người dùng xác nhận đã đăng", { exact: true })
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
    await row.getByRole("button", { name: "Lưu trữ", exact: true }).click();
    await button("Xác nhận lưu trữ").click();
    await page.getByLabel("Trạng thái bài").selectOption("archived");
    await button("Khôi phục").click();
    await page.getByLabel("Trạng thái bài").selectOption("draft");
    await button("Mở Bài A").waitFor();
  },
);
