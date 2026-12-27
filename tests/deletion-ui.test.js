const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright");
const { workspaceService } = require("../electron/storage/service");
const { openWorkspace } = require("../electron/storage/connection");
const { saveSchedule } = require("../electron/storage/snapshots");

test(
  "Deletion dialogs: cancellation, mixed result, scheduled rows and archived groups",
  { skip: !process.env.FT_SMOKE },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-delete-ui-"));
    let app;
    t.after(async () => {
      await app?.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const storage = workspaceService(dir);
    const group = storage.directory.upsert({
      label: "Nhóm đang dùng",
      url: "https://facebook.com/groups/linked",
      folder: "",
    });
    const protectedPost = storage.posts.list()[0].id;
    storage.posts.save(protectedPost, {
      title: "Bài đang được giữ",
      body: "Bản chụp",
      groupIds: [],
    });
    const other = storage.posts.create();
    storage.posts.save(other, { title: "Bài có thể xóa", groupIds: [] });
    storage.close();
    const db = openWorkspace(dir);
    try {
      saveSchedule(db, {
        postId: protectedPost,
        groupIds: [group],
        dueAt: Date.now() + 3600000,
      });
    } finally {
      db.close();
    }
    app = await _electron.launch({ args: [".", "--user-data-dir=" + dir] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(6000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const nav = (name) =>
      page
        .getByRole("navigation")
        .getByRole("button", { name, exact: true })
        .click();
    await nav("Bài viết");
    await page
      .getByLabel("Chọn bài Bài đang được giữ", { exact: true })
      .check();
    await page.getByLabel("Chọn bài Bài có thể xóa", { exact: true }).check();
    await button("Xóa vĩnh viễn bài đã chọn").click();
    const modal = page.getByRole("dialog");
    await modal.getByRole("button", { name: "Hủy", exact: true }).click();
    await modal.waitFor({ state: "hidden" });
    assert.equal(
      await page.evaluate(async () => (await window.api.listPosts()).length),
      2,
    );
    await button("Xóa vĩnh viễn bài đã chọn").click();
    async function shot(name) {
      if (!process.env.FT_PHASE66_SHOTS) return;
      fs.mkdirSync(process.env.FT_PHASE66_SHOTS, { recursive: true });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(1366, 768),
      );
      await page.screenshot({
        path: path.join(process.env.FT_PHASE66_SHOTS, name + ".png"),
      });
    }
    await shot("xac-nhan-xoa");
    await modal
      .getByRole("button", { name: "Xóa vĩnh viễn", exact: true })
      .click();
    await modal.getByText("Đã xóa 1 · Bị chặn 1 · Không còn 0").waitFor();
    await modal.getByText(/Bài viết còn lịch đang chờ hoặc bị lỡ/).waitFor();
    await shot("ket-qua-xoa");
    await button("Đóng kết quả").click();
    await nav("Lịch đăng bài");
    await button("Xóa vĩnh viễn lịch Bài đang được giữ").click();
    await modal
      .getByRole("button", { name: "Xóa vĩnh viễn", exact: true })
      .click();
    await modal.getByText("Đã xóa 1 · Bị chặn 0 · Không còn 0").waitFor();
    await button("Đóng kết quả").click();
    await page.getByText("Không có lịch phù hợp", { exact: true }).waitFor();
    await nav("Bài viết");
    await button("Thao tác bài Bài đang được giữ").click();
    await button("Xóa vĩnh viễn bài Bài đang được giữ").click();
    await modal
      .getByRole("button", { name: "Xóa vĩnh viễn", exact: true })
      .click();
    await button("Đóng kết quả").click();
    await page
      .getByText("Không có bài viết phù hợp", { exact: true })
      .waitFor();
    await nav("Nhóm Facebook");
    await button("Lưu trữ Nhóm đang dùng").click();
    await button("Xác nhận").click();
    await button("Thao tác danh bạ").click();
    await button("Nhóm đã lưu trữ").click();
    await page.getByLabel("Đánh dấu Nhóm đang dùng", { exact: true }).check();
    await button("Thao tác nhóm đã chọn").click();
    await button("Xóa vĩnh viễn nhóm đã chọn").click();
    await modal
      .getByRole("button", { name: "Xóa vĩnh viễn", exact: true })
      .click();
    await modal.getByText("Đã xóa 1 · Bị chặn 0 · Không còn 0").waitFor();
    await button("Đóng kết quả").click();
    await page.getByText("Chưa có nhóm đã lưu trữ", { exact: true }).waitFor();
  },
);
