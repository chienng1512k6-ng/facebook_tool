# Kiểm thử cập nhật Windows cô lập

Cặp thử A **1.0.1** và B **1.0.2** được build từ bản sao mã nguồn, chỉ đổi nguồn cập nhật sang `http://127.0.0.1:43127/` và tăng phiên bản B. Không dùng các bộ cài thử để phát hành: chúng giữ nguyên định danh NSIS, EXE và thư mục dữ liệu của ứng dụng thật. Chỉ cài trong Windows VM/Sandbox có thể hoàn nguyên, không có dữ liệu cá nhân và không cấp mạng ra Facebook. Hai bản chưa ký mã; SHA-512 của gói tải không chứng minh danh tính nhà phát hành. Schema vẫn là 9; không thêm migration cho updater.

## Chuẩn bị

1. Chuyển các thư mục đầu ra `A`, `B`, `fixture-profile` và [máy chủ thử](../scripts/serve-updater-lab.js) vào máy Windows cô lập; chỉ truyền bản sao.
2. Trong máy cô lập có Node.js, chạy `node serve-updater-lab.js B`. Nguồn chỉ lắng nghe loopback và chỉ phục vụ metadata, EXE và blockmap của B. Có thể thấy 404 cho blockmap của A; updater phải tải lại toàn bộ B và vẫn kiểm tra SHA-512. Không đổi cấu hình xác minh bảo mật.
3. Cài A, bỏ chọn mở ngay khi kết thúc. Trong **máy cô lập**, đặt bản sao dữ liệu giả lập vào `%APPDATA%\Multi-Post` khi ứng dụng đã đóng. Bản giả lập có bài kèm ảnh, thiết lập mật độ, lịch đã thực hiện, lịch quá hạn, lịch tương lai và lượt chưa chạy. Không chép dữ liệu thật.
4. Mở A từ shortcut. Ghi lại phiên bản, ảnh, cấu hình, lịch sử, trạng thái lịch quá hạn và ID lượt. Dùng dữ liệu sau lần mở này làm mốc vì việc khởi động A tự nó đã áp dụng quy tắc đánh dấu lịch bị lỡ và phục hồi lượt.

## Thử cài và đối soát

1. Nhấn **Kiểm tra cập nhật**. Phải thấy 1.0.2, máy chủ chỉ ghi yêu cầu metadata, chưa tải EXE. Nhấn **Tải bản cập nhật** và chờ trạng thái đã xác minh.
2. Thoát bình thường, mở lại từ shortcut. Phải vẫn là A. Kiểm tra và chọn tải lại nếu giao diện đã mất trạng thái; updater có thể tái sử dụng cache đã xác minh.
3. Để thử đang bận mà không mở Facebook: trong phiên chạy kiểm thử có Playwright Electron, lấy khóa của mô-đun `electron/poster.js` trong Main bằng `poster.lease.acquire("lab-fixture")`. Khi giữ khóa, nhấn cài và xác minh thông báo đang xử lý xuất hiện, EXE vẫn là A. Giải phóng khóa trước lần thử tiếp theo. Không thêm cổng điều khiển fixture vào bản production.
4. Nhấn **Khởi động lại để cập nhật** khi rảnh. Quan sát tiến trình NSIS, chờ ứng dụng mở lại; nếu wizard không tự mở, dùng shortcut. Kiểm tra **Cài đặt** và Properties của EXE đều là 1.0.2.
5. So sánh cấu hình, lịch, đích và nhật ký, nội dung bài, các liên kết ảnh và byte ảnh trước/sau. Đóng ứng dụng trước khi sao chép SQLite và chạy `PRAGMA integrity_check`, `PRAGMA foreign_key_check`. Kiểm tra không tạo lượt từ lịch quá hạn, không tăng số lần gửi của đích đã hoàn tất, và lịch tương lai vẫn còn. Không suy luận “không gửi trùng” chỉ từ UI; đối chiếu `attempt_count`, `submitted_at` và số lượt theo ID lịch.

Kiểm tra tải thành công có thể thực hiện trong bản unpacked bằng trình điều khiển kiểm thử cục bộ, nhưng không thay thế bước NSIS thực sự cài B rồi khởi động lại. Ghi riêng kết quả chữ ký Authenticode trên A và B; không gọi bản NotSigned là đã xác minh nhà phát hành. Cặp A/B cũ chỉ thử mã ở thời điểm tạo cặp; dùng cặp build mới trong VM nếu muốn xác nhận hành vi của mã hiện tại.

## Kiểm tra tích hợp Facebook trước phát hành

- Bộ cài kiểm thử cuối ở `dist/windows-x64-final-check/` dùng GitHub Releases. Không dùng bộ này thay A hoặc B của nguồn loopback. Kiểm thử NSIS A → B vẫn chưa chạy.
- Trên môi trường kiểm thử riêng, người dùng tự mở Facebook, chuyển sang Page được phép sử dụng và đối chiếu Page ID với Page đang hoạt động. Dùng một nhóm thử để đối chiếu URL và tình trạng **Đã tham gia** hoặc **Đang chờ duyệt**. Thử nhập ID của Page khác: ứng dụng phải không bấm và phải báo cần xử lý thủ công.
- Dừng ở kiểm tra chỉ đọc trừ khi người dùng **chủ động cho phép gửi thật**. Nếu được phép, chọn đúng một nhóm được phép thử: kiểm tra Join chỉ bấm một lần, không điền biểu mẫu hoặc quy tắc; thử **Chỉ chuẩn bị** trước khi cấp quyền **Đăng**. Không coi đã bấm là đã gia nhập hoặc đã đăng. Nếu giao diện không khớp tín hiệu, ghi lại kết quả thủ công; không buộc ứng dụng bấm. Giữ riêng kiểm thử cập nhật và phiên Facebook thật.
