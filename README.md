# Facebook Tools

Ứng dụng desktop hỗ trợ quản lý danh bạ nhóm, soạn nội dung, chuẩn bị bài hoặc bấm **Đăng** lên các nhóm Facebook đã chọn. Ứng dụng sử dụng hồ sơ Chrome/Edge riêng trên máy, không lưu mật khẩu vào SQLite và không cho biết bài đã được Facebook xuất bản chỉ vì đã bấm nút Đăng.

## Cài mới hoặc nâng cấp Windows

**Cài đè, không gỡ trước**, nếu vẫn dùng cùng tài khoản Windows, phạm vi cài đặt (riêng người dùng hoặc mọi người dùng) và vị trí cài. NSIS giữ định danh `com.multipost.app`, dùng lại vị trí cài đã đăng ký và tách tệp chương trình khỏi dữ liệu. Cấu hình hiện tại đặt `deleteAppDataOnUninstall: false`. Đây là kết luận từ cấu hình và script; bộ cài rà soát chưa được chạy để xác nhận nâng cấp thực tế.

| Trường hợp | Cách làm |
|---|---|
| Chưa từng cài | Lấy bộ cài có tên `Facebook-Tools-Setup-<phiên bản>-x64.exe` từ [GitHub Releases](https://github.com/chienng1512k6-ng/facebook_tool/releases) khi có bản được công bố. Kiểm tra phiên bản và SHA-512 nếu có metadata. `win-unpacked` không phải bộ cài; không dùng cặp A/B loopback để cài thật. Hiện bản 1.0.1 của đợt rà soát là artifact cục bộ chưa phát hành. |
| Bản 1.0.0 | Tạm dừng công việc, thoát ứng dụng, sao lưu như bên dưới, rồi chạy bộ cài NSIS mới để cài đè. Bản 1.0.0 không có updater. |
| Bản đã có updater | Sau khi sao lưu, dùng **Kiểm tra cập nhật → Tải bản cập nhật → Khởi động lại để cập nhật** khi không còn tác vụ. Nếu chưa có bản trên đúng kênh, không có gì để tải. Kiểm thử NSIS tự cập nhật A → B và mở lại trên Windows cô lập vẫn chưa thực hiện. |
| Cài lỗi hoặc khác phạm vi/vị trí | Không cài chồng sang phạm vi khác để thử. Kiểm tra bản đang cài và đích shortcut; NSIS dùng thư mục chương trình theo người dùng hoặc `Program Files` và có thể dùng thư mục tùy chọn. Nếu buộc phải đổi phạm vi hoặc loại bỏ bản cài lỗi, sao lưu trước, gỡ đúng bản và **không chọn xóa dữ liệu**, rồi cài lại ở phạm vi mong muốn. |

Sau cài, mở từ shortcut và kiểm tra phiên bản trong **Cài đặt → Cập nhật ứng dụng**; đối chiếu bài, ảnh, nhóm và lịch trước khi tiếp tục hàng đợi. Không dùng cờ gỡ cài đặt `--delete-app-data`: script NSIS có thể xóa cả cơ sở dữ liệu, ảnh và phiên trình duyệt trong thư mục dữ liệu. Bộ cài chưa ký có thể bị Windows cảnh báo không xác minh được nhà phát hành. SHA-512 chỉ đối chiếu byte với metadata, không xác minh nhà phát hành. Không tắt SmartScreen hoặc antivirus; nếu nguồn hoặc chính sách máy không tin cậy, dừng cài.

## Chạy từ mã nguồn

- Máy Windows x64 để chạy và đóng gói bản Windows; có Google Chrome hoặc Microsoft Edge để kết nối Facebook.
- Dùng Node.js có `node:sqlite` để chạy kiểm thử từ terminal (môi trường đối chiếu: Node 26.13.0, npm 11.20.0). Electron 45.8.2 dùng Node riêng; không cài trình điều khiển SQLite bổ sung.
- Dùng npm và lockfile của dự án. Không cần tải Chromium của Playwright.

```powershell
npm ci
npm start
```

`npm start` build renderer trước khi mở cửa sổ. Khi chạy không có cờ hồ sơ thử nghiệm, ứng dụng mở kho dữ liệu thật của người dùng; lần đầu có thể nhập dữ liệu JSON cũ.

## Kết nối Facebook

Vào **Cài đặt → Mở Facebook**. Ứng dụng thử Chrome trước, rồi Edge nếu không mở được Chrome; không gắn vào cửa sổ trình duyệt cá nhân đang chạy. Tự đăng nhập trong cửa sổ vừa mở và xử lý xác minh nếu Facebook yêu cầu. Trình duyệt đã mở không đồng nghĩa tài khoản đã đăng nhập. Lần sau ứng dụng dùng lại hồ sơ riêng đã lưu, trừ khi phiên đã hết hạn hoặc bị Facebook thu hồi.

## Quản lý nhóm

- Thêm nhóm bằng URL trực tiếp, phân loại, tìm kiếm theo tên/URL, lọc và phân trang. Lựa chọn mặc định của danh bạ chỉ được sao chép khi tạo bài mới.
- **Nhập nhóm Facebook**: chọn CSV, JSON, TXT hoặc dán URL, xem trước nhóm hợp lệ, trùng hay thiếu định danh, sau đó xác nhận nhập. Xem [định dạng, giới hạn và quy tắc đối chiếu](docs/storage.md#nhập-danh-bạ-nhóm).
- **Lấy nhóm từ Chrome**: trong Chrome do ứng dụng mở, tự chọn Profile/Fanpage, mở danh sách nhóm đã tham gia rồi chọn đúng tab và xác nhận tên nguồn. Chỉ dùng khi được phép thu thập tự động. Có thể dừng; các lô đã lưu vẫn còn. Bộ lọc **Nhóm tham gia** hiển thị nhóm quan sát được, không chứng minh quyền thành viên hoặc danh sách đầy đủ. Tính năng này không hỗ trợ Edge.
- Có thể lưu trữ/khôi phục nhóm theo lô. Xóa vĩnh viễn bị chặn nếu còn quan hệ nghiệp vụ; thao tác này không rời nhóm trên Facebook.

## Bài viết và mẫu

Tạo bản nháp trong **Bài viết**, nhập tiêu đề và nội dung, chọn hoặc kéo thả nhiều ảnh. Có thể xem trước, đổi thứ tự, bỏ ảnh và chọn nhóm riêng cho bài. Hộp chọn nhóm hỗ trợ lọc, chọn theo trang hoặc toàn bộ kết quả lọc; kiểm tra phạm vi và tổng số nhóm trước khi lưu. Bản nháp tự lưu, nhưng nên chờ báo đã lưu trước khi tiếp tục. Nhân bản tạo bài độc lập mà không sao chép lịch hay lượt. Lưu trữ bài không xóa ảnh.

Tạo, phân loại và tìm kiếm mẫu trong **Mẫu nội dung**. Có thể tạo bài từ mẫu hoặc áp dụng vào bài đang sửa; xác nhận nếu thay nội dung đã có. Nội dung được sao chép, vì vậy sửa/xóa mẫu không đổi các bài đã tạo.

## Chế độ thực thi, lịch và lịch sử

- **Chỉ chuẩn bị**: điền nội dung và chuyển ảnh vào trình soạn, không bấm Đăng. Nếu bạn tự đăng, có thể xác nhận thủ công trong ứng dụng.
- **Đăng** / **Đăng lên Facebook**: chỉ dùng khi bạn chủ động cấp quyền cho lượt hoặc lịch. Sau các kiểm tra trước gửi, ứng dụng bấm nút Đăng trong đúng hộp thoại. **Đã bấm Đăng thành công** chỉ xác nhận thao tác click, không xác minh bài đã xuất bản hay được duyệt. Ứng dụng yêu cầu xác nhận Page đọc được từ trình duyệt và kiểm tra lại trước mỗi lần gửi. Không xác minh số lượng ảnh tải lên. Sau click, ứng dụng chờ tín hiệu kết thúc; nếu thiếu bằng chứng thì tạm dừng và giữ tab để đối soát. Lượt cũ thiếu Page không được tự gửi: hãy hủy phần còn chờ rồi tạo lượt mới, hoặc sửa và lưu lại lịch chưa chạy.
- **Lịch đăng bài**: lưu nội dung, ảnh theo thứ tự và nhóm riêng cho lịch. Sửa bài nguồn không làm đổi lịch. Lịch chỉ được kiểm tra khi ứng dụng chạy; lịch bị lỡ cần được xử lý thủ công, không tự chạy bù.
- Cài mới không tạo danh mục hoặc mẫu minh họa. Dữ liệu cũ không bị dọn tự động. Nhóm mới thêm không tự trở thành lựa chọn mặc định.
- **Soạn và lên lịch**: thanh cuối chứa Chỉ chuẩn bị, Đăng và Lên lịch đăng. Lịch bị lỡ cần xác nhận trước khi chạy; form lịch có nút Lưu riêng ngoài vùng cuộn.
- **Hàng đợi**: xử lý từng đích, hỗ trợ tạm dừng, tiếp tục và hủy đích chưa chạy. Khi tình trạng sau gửi chưa rõ, kiểm tra trên Facebook trước khi xác nhận hoặc chủ động thử lại; ứng dụng không tự click lại. Chi tiết hiển thị 50 nhóm một trang, có bộ lọc cần xử lý. Chỉ chuẩn bị giữ tối đa 5 tab do worker mở; đóng bớt tab đã xử lý rồi tiếp tục lượt.
- **Lịch sử**: tra cứu bản chụp, kết quả và chẩn đoán từng đích. **Tổng quan** phân biệt số đích đã chuẩn bị, đã bấm Đăng, xác nhận và lỗi; số lần click không phải số bài Facebook đã xuất bản.

## Khoảng nghỉ và gia nhập nhóm bằng Page

- Khi chọn **Đăng** hoặc lập lịch ở chế độ đăng, chọn 1, 3, 5, 10 phút hoặc nhập phút/giây. Mặc định là 180 giây. Hàng đợi đếm ngược theo thời điểm đã lưu trong SQLite, kể cả khi mở lại ứng dụng. Đây không phải biện pháp bảo đảm tránh bị hạn chế.
- Trong **Nhóm Facebook → Gia nhập nhóm bằng Page**, chuyển sang Page đích trong Chrome/Edge rồi nhập **Page ID đích**, chọn nhóm và xác nhận. ID nhập chỉ để đối chiếu; tool không gửi khi không đọc được Page đang hoạt động hoặc URL nhóm không khớp. Gia nhập chạy tuần tự, không có khoảng nghỉ cố định. Tool bỏ qua nhóm đã tham gia hoặc đang chờ duyệt; biểu mẫu và quy tắc nhóm do người dùng xử lý.
- Khi Facebook chặn thao tác hoặc yêu cầu xác minh, cả hai hàng đợi dừng và giữ nguyên mục chờ. Xử lý trực tiếp trên Facebook rồi chủ động bỏ dừng. Mục chưa rõ kết quả không được gửi lại tự động.
- **Thêm nhóm trong cùng một lần đăng** chưa khả dụng: chưa có bằng chứng giao diện và cách xác minh kết quả từng nhóm. Luồng hiện tại vẫn đăng từng nhóm.

Chọn một nhóm và bấm **Chẩn đoán 1 nhóm (chỉ đọc)** để kiểm tra Page, URL và nút gia nhập mà không gửi yêu cầu. Nhận diện trên Facebook thật chưa được xác minh; nếu không đọc được Page thì giữ lượt dừng. Lượt cũ không có Page đích phải hủy các mục chờ trước khi xếp lượt mới; lịch sử giữ nguyên.

## Dữ liệu, sao lưu và nâng cấp

Trên Windows, dữ liệu mặc định nằm tại `%APPDATA%\Multi-Post`: database `facebook-tools.db`, ảnh trong `media/` và hồ sơ trình duyệt trong `chrome-profile/`. Không nằm trong thư mục cài đặt. Giữ nguyên định danh `com.multipost.app` và tên EXE nội bộ `Multi-Post.exe` để tương thích nâng cấp.

1. Tạm dừng công việc, chờ thao tác đang gửi kết thúc, rồi đóng ứng dụng và cửa sổ Chrome/Edge do ứng dụng quản lý.
2. Sao lưu nguyên thư mục dữ liệu vào nơi được bảo vệ, kể cả các tệp SQLite phụ nếu có. Hồ sơ trình duyệt có dữ liệu phiên nhạy cảm, không chia sẻ hoặc đưa lên Git.
3. Nếu nâng cấp lỗi, đóng ứng dụng và giữ riêng thư mục dữ liệu hiện tại. Khi quay lại bản cũ, chỉ dùng **cả bộ** sao lưu trước nâng cấp tương thích với bản đó; không chạy bản cũ trên SQLite đã nâng schema. Không trộn DB với media hoặc hồ sơ khác; trình duyệt có thể yêu cầu đăng nhập lại.
4. Nếu nhập JSON báo lỗi, giữ nguyên JSON và bản sao lưu. Ứng dụng không tự dùng `.bak` thay tệp gốc và không dùng JSON làm nguồn ghi sau khi chuyển sang SQLite. Không xóa DB để ép nhập lại.

Xem [schema và migration](docs/storage.md#sqlite-và-migration) để kiểm tra bản sao DB ở chế độ chỉ đọc.

## Đóng gói Windows x64

```powershell
npm run dist:win
```

Script build renderer rồi chạy electron-builder 24.13.3 với NSIS x64, không tải bộ cài lên GitHub. Đầu ra ở `dist/windows-x64-branded/`: bộ cài `Facebook-Tools-Setup-1.0.1-x64.exe`, `latest.yml`, tệp `.blockmap` và bản `win-unpacked/`. Tên hiển thị là **Facebook Tools**. Logo [SVG](renderer/assets/facebook-tools.svg) dùng chung với sidebar; [ICO](renderer/assets/facebook-tools.ico) có 16, 32, 48 và 256 px. Sau khi sửa SVG, có thể tạo lại PNG/ICO bằng `node scripts/build-brand-icon.js` với Chrome đã cài.

**Icon và metadata không cần chứng thư ký mã.** Giữ bước chỉnh tài nguyên EXE; không đặt `signAndEditExecutable=false` cho bản phát hành. Trên máy build đã gặp lỗi tạo symbolic link khi giải nén phần `darwin` của `winCodeSign-2.6.0`. Cách đã dùng là giải nén archive chính thức do electron-builder tải vào cache riêng bằng 7-Zip với `-xr!darwin`, giữ cấu trúc `winCodeSign/winCodeSign-2.6.0` trong cache rồi đặt `ELECTRON_BUILDER_CACHE` trỏ tới cache đó. Bản thử không dùng chứng thư; không thay đổi cấu hình bảo mật Windows.

### Bản bàn giao được đối chiếu

Tệp bộ cài **1.0.0** của bản bàn giao cũ có **118.202.464 byte**, SHA-256 `555276B580C6C4EBEC639BC90E78F6DA16A1F32BB5004A4B894E6452C44359B9`. Bộ cài và EXE ứng dụng của bản bàn giao đó chưa ký mã. Hash không áp dụng cho bản 1.0.1 hoặc lần build khác. Báo cáo bàn giao cũ ghi **90/90** kiểm thử đạt, không bỏ qua; đó là số liệu lịch sử.

## Cập nhật ứng dụng Windows

Bản **1.0.0 không có updater**. Sao lưu dữ liệu và cài đè thủ công bản đầu tiên có updater bằng bộ cài NSIS. Không gỡ bản cũ hoặc chuyển thư mục dữ liệu chỉ để cập nhật. Bản phát triển và `win-unpacked` không kết nối kênh cập nhật production.

1. Mở **Cài đặt → Cập nhật ứng dụng → Kiểm tra cập nhật**.
2. Nếu có bản mới, đọc ghi chú phát hành và bấm **Tải bản cập nhật**. Kiểm tra không tự tải.
3. Khi sẵn sàng, bấm **Khởi động lại để cập nhật**. Nếu còn thao tác trình duyệt, tác vụ đang xử lý hoặc thay đổi chưa lưu, hoàn tất công việc rồi thử lại. Ứng dụng không tự cài khi thoát; lịch tương lai không chặn cập nhật.
4. Nếu lỗi mạng hoặc thiếu bản phát hành/tệp metadata, bản hiện tại vẫn được giữ nguyên. Thử lại sau khi nguồn hoạt động. Không tải bộ cài từ nguồn không xác định.

Ứng dụng dùng kênh stable của GitHub Releases. Push mã không phát hành bản mới. Sau khi tăng phiên bản, build trên Windows rồi chạy `node scripts/verify-windows-release.js`. Tải EXE, `latest.yml` và `.blockmap` **từ cùng một lần build** vào Release của tag tương ứng. Có thể dùng [workflow bản nháp](.github/workflows/windows-release.yml) qua **Run workflow** hoặc push tag `vX.Y.Z` khớp phiên bản; push nhánh bình thường không tạo release. Kiểm tra artifact và kiểm thử nâng cấp A → B trên máy thử trước khi công bố bản nháp. Bản thử chưa ký mã không chứng minh được xác minh nhà phát hành trên Windows; không tắt kiểm tra chữ ký để vượt lỗi.

Schema hiện tại là 12; xem [lịch sử migration](docs/storage.md#sqlite-và-migration). Kiểm tra SHA-512, chữ ký nhà phát hành và kiểm thử cài/khởi động lại A → B là ba phép kiểm riêng. Xem [quy trình thử nâng cấp cô lập](docs/updater-lab.md).

## Kiểm thử

```powershell
npm run build:renderer
$env:FT_SMOKE='1'
$env:FB_BROWSER_TEST='1'
$env:FT_PACKAGED_EXE=(Resolve-Path 'dist/windows-x64-branded/win-unpacked/Multi-Post.exe').Path
npm test
git diff --check
```

Đặt `FT_PACKAGED_EXE` khi đã có bản đóng gói; nếu không, bỏ biến và phép kiểm riêng cho bản đóng gói sẽ bỏ qua. Hai biến còn lại bật kiểm thử Electron và trình duyệt mô phỏng. Test dùng dữ liệu tạm; không mở Facebook thật hay dùng hồ sơ cá nhân.

## Xử lý lỗi và giới hạn

| Hiện tượng | Cách xử lý |
|---|---|
| Không mở được Facebook hoặc báo hết phiên | Kiểm tra Chrome/Edge đã cài; mở lại bằng nút trong ứng dụng rồi tự đăng nhập hoặc xác minh. Không vượt checkpoint. |
| Không nhận diện được vùng nhóm | Chọn đúng tab danh sách đã tham gia và xem chẩn đoán vùng đọc. Không coi nhóm thiếu trong một lần đọc là đã rời nhóm. |
| Lịch bị lỡ | Mở chi tiết lịch để xem xét xử lý hoặc bỏ qua; không chờ ứng dụng tự chạy bù. |
| Đích chưa rõ kết quả | Kiểm tra trong đúng nhóm trước khi xác nhận hay thử lại. Không coi đó là lỗi từ chối chắc chắn của Facebook. |
| Không xóa được bản ghi | Xem lý do của từng mục. Xử lý liên kết hoặc lịch đang chờ, hoặc dùng Lưu trữ nếu chỉ muốn ẩn. |
| SQLite bận, lỗi khi khởi động | Đóng các ứng dụng đang mở DB, giữ nguyên dữ liệu cùng bản sao lưu và kiểm tra thông báo trước khi mở lại. |

Giao diện Facebook có thể đổi, quyền nhóm và xét duyệt do Facebook quản lý. Ứng dụng không bảo đảm đọc đủ danh sách nhóm, không xác minh xuất bản sau click và chưa có chức năng xóa lịch sử lượt.
