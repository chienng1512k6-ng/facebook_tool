# Multi-Post

Standalone desktop app. Write a caption, attach one or more photos, pick which
Facebook groups to post to, then:

1. **Open Facebook & log in** — opens your installed Google Chrome (or Microsoft
   Edge) on the FB login page. Log in once; the session is remembered for next time.
2. **Prepare only** — fills the composer and leaves the final action to you.
   **Publish** — after you approve a run or explicitly choose Publish for a
   schedule, the app clicks Post for each eligible group and records whether
   the click completed, not whether Facebook published the post.

The app drives your own installed browser —
**Google Chrome or Microsoft Edge must be installed** on the machine.

## Run from source (dev)

```bash
npm ci
npm start
```

## Build installers

```bash
npm run dist:win
```

Produces a Windows x64 NSIS installer in `dist/`. Playwright uses the installed Chrome/Edge.

## How it works

- `electron/main.js` — Electron main process; owns the Playwright browser, handles
  file picking and the SQLite workspace under the app's userData.
- `electron/poster.js` — launches the user's installed Chrome/Edge via Playwright's
  `channel` option (FB login persists in a profile dir), then fills each group's
  composer with caption + photos. In publish mode it verifies the composer and
  hands off to `electron/publish.js` to click Post and record the click result.
- `renderer/` — the form (caption, photo picker, group list with checkboxes,
  progress log).

## Notes

- Facebook changes its page layout often. If auto-fill misses on a group, the log
  shows `⚠` and leaves the tab open — just fill that one manually.
- Tabs open one at a time on purpose; opening many at once trips Facebook's bot checks.
- The current caption, groups, categories, templates, selection and image order survive restart.

## SQLite trên Windows

Dùng npm với Node có `node:sqlite` (đã kiểm thử Node 26.13.0); Electron 45.8.2 mang Node 24.24.0 riêng. Không cài driver native. Chạy `npm ci`, `npm run build:renderer`; để mở bình thường dùng `npm start`. **Lần mở bình thường đầu tiên sẽ nhập cấu hình hiện có**. Để nghiệm thu không dùng dữ liệu cá nhân, dùng các bài test dưới đây, không mở ứng dụng bằng profile chính.

```powershell
npm run build:renderer
$env:FB_BROWSER_TEST='1'
$env:FT_SMOKE='1'
npm test
npm run dist:win
$env:FT_PACKAGED_EXE=(Resolve-Path 'dist/win-unpacked/Multi-Post.exe').Path
node --test tests/electron-smoke.test.js
```

Trên máy build thiếu quyền tạo symbolic link khi giải nén winCodeSign, riêng **bản thử không ký** có thể dùng `npx --no-install electron-builder --win nsis --x64 -c.win.signAndEditExecutable=false`. Điều này bỏ cả bước chỉnh metadata/icon EXE; không phải cấu hình phát hành.

DB là `facebook-tools.db` trong `app.getPath('userData')` (mặc định Windows: `%APPDATA%\Multi-Post`). DB không nằm trong thư mục cài. Ảnh trong `media/`; phiên trình duyệt vẫn ở `chrome-profile/`. Sao lưu dữ liệu khi đã đóng ứng dụng; giữ cả media và các file SQLite phụ nếu có. Không ghi đè DB đang mở.

Lần nhập đầu sao lưu nguyên byte JSON vào `pre-sqlite-*/`. Sau chuyển đổi, JSON và .bak chỉ là bản cũ; sửa chúng không thay đổi ứng dụng. Nếu nhập thất bại, giữ nguyên DB, JSON, backup; sửa nguyên nhân được báo rồi mở lại. Nếu chỉ còn .bak, người dùng phải quyết định bản nào cần phục hồi trước. Không xóa DB để “chạy lại migration”.

**Kiểm tra chỉ đọc:** mở bản sao DB bằng SQLite hỗ trợ STRICT, ở chế độ read-only (ví dụ `sqlite3 -readonly facebook-tools.db` nếu đã có CLI); chạy `PRAGMA integrity_check;`, `PRAGMA foreign_key_check;`, `SELECT version,name,source_kind FROM schema_migrations ORDER BY version;`. Kết quả mong đợi: `ok`, không có dòng lỗi FK, hai dấu schema/nguồn riêng biệt. Xem [schema và ERD](docs/storage.md) và [DDL đầy đủ](electron/storage/schema.sql).

**Giai đoạn 4:** sau khi nâng cấp thành công sẽ có thêm dấu phiên bản 3 (`post_groups`). Trang **Bài viết** mở danh sách bản nháp; **Tổng quan** mở lại bài đang soạn gần nhất. Nhóm mặc định chỉ được sao chép lúc tạo bài mới. Xem các quy tắc nâng cấp và lưu trữ trong [tài liệu kho dữ liệu](docs/storage.md).


**Lên lịch đăng:** mở một bài đã lưu, chọn **Lên lịch đăng** rồi chọn **Chỉ chuẩn bị** hoặc **Đăng lên Facebook**. Lịch cũ giữ chế độ chỉ chuẩn bị. Lịch bị lỡ sau khi tắt hoặc ngủ máy cần được xử lý thủ công. Khi kết quả gửi không rõ, kiểm tra Facebook trước khi chọn thử lại. Xem [quy tắc gửi và phục hồi](docs/storage.md#chế-độ-đăng-lên-facebook).


**Giai đoạn 6.5:** vào **Nhóm Facebook → Nhập nhóm Facebook** để chọn JSON/CSV/TXT hoặc dán URL. Kiểm tra báo cáo xem trước trước khi xác nhận. Xem [định dạng và giới hạn nhập nhóm](docs/storage.md#giai-đoạn-65-nhập-danh-bạ-nhóm).
