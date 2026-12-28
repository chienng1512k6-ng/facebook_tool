# Hướng dẫn phát triển Facebook Tools

## Phạm vi và công nghệ

Facebook Tools là ứng dụng desktop quản lý nhóm và chuẩn bị bài viết Facebook, phát triển từ [elohalili/multi-post](https://github.com/elohalili/multi-post). Dự án dùng Electron, Node.js, Playwright và SQLite. SQLite đã được triển khai, không còn là hạng mục dự kiến.

## Quy tắc phát triển

- Giữ các chức năng đang hoạt động và dùng tiếng Việt cho giao diện.
- Tách các mô-đun theo trách nhiệm; không thêm phụ thuộc nếu không cần thiết.
- Không lưu mật khẩu Facebook dạng văn bản thuần. Bảo vệ phiên đăng nhập hiện có và không đưa hồ sơ trình duyệt hay dữ liệu phiên vào Git.
- Phải có xác nhận chủ động của người dùng trước khi đăng bài. Chọn và xác nhận chế độ đăng cho một lượt hoặc cấu hình lịch cho phép chạy trong phạm vi các đích đã chọn; thao tác chỉ chuẩn bị không cấp quyền đăng.
- Tôn trọng quyền truy cập, điều khoản Facebook và quy định của nhóm.
- Kiểm thử sau mỗi thay đổi lớn và ghi lại các quyết định kiến trúc quan trọng.
- Chạy `npm run build:renderer`, các bài kiểm thử liên quan và `git diff --check`. Khi sửa đóng gói, build vào thư mục riêng nếu cần giữ bản cũ; chạy `node scripts/verify-windows-release.js <thư-mục-build>`.
- Dùng SQLite, hồ sơ trình duyệt và trang mô phỏng riêng. Không chạy bộ cài trên môi trường đang dùng để thử nâng cấp, không đưa artifact loopback vào GitHub Releases, không xóa dữ liệu thật để xử lý migration lỗi.

## Phạm vi hiện có

Ứng dụng có Tổng quan, Nhóm Facebook, Bài viết, Mẫu nội dung, Lịch đăng bài, Hàng đợi, Lịch sử và Cài đặt. Bài viết hỗ trợ nhiều ảnh. Xem [hướng dẫn sử dụng](README.md) và [kiến trúc, lưu trữ](docs/storage.md) để biết hành vi và giới hạn.
