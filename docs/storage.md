# Kiến trúc và kho dữ liệu Facebook Tools

## Kiến trúc

| Thành phần | Trách nhiệm |
|---|---|
| [Electron Main](../electron/main.js) | Quản lý vòng đời ứng dụng, đường dẫn dữ liệu, hộp thoại và kiểm tra IPC; khởi tạo SQLite, lịch và hàng đợi. IPC chỉ chấp nhận main frame của cửa sổ ứng dụng, đối chiếu đường dẫn tệp đã giải mã. |
| [Preload](../electron/preload.js) | Cung cấp API nghiệp vụ qua context bridge; không cấp API SQL, trình duyệt hay hệ thống tệp tùy ý. |
| [Renderer](../renderer/) | React hiển thị giao diện và quản lý trạng thái tương tác. Giữ contextIsolation; không bật nodeIntegration. |
| [Worker hàng đợi](../electron/queue-worker.js) và [adapter trình duyệt](../electron/poster.js) | Worker chạy tuần tự trong Main; adapter dùng Playwright điều khiển hồ sơ Chrome/Edge riêng. Bộ đọc danh sách nhóm giữ quyền trình duyệt độc quyền, không chia sẻ đồng thời với Worker. |
| [Worker nhập nhóm](../electron/group-import-worker.js) | Luồng Node.js riêng thực hiện nhập và các truy vấn danh bạ theo yêu cầu; có kết nối SQLite riêng, không nhận IPC trực tiếp từ renderer. |

Đường dẫn dữ liệu Windows mặc định là %APPDATA%\Multi-Post. Thư mục chrome-profile/ giữ dữ liệu phiên của trình duyệt; không lưu mật khẩu, cookie hoặc token vào database. Xem [cách sao lưu và nâng cấp](../README.md#dữ-liệu-sao-lưu-và-nâng-cấp).

## SQLite và migration

[DDL gốc](../electron/storage/schema.sql) và [các migration trong connection.js](../electron/storage/connection.js) là nguồn chính xác cho kiểu cột, giá trị mặc định, chỉ mục, CHECK, trigger và khóa ngoại. Phiên bản hiện tại là 13, gồm 19 bảng. Tất cả bảng đều STRICT; thời điểm là INTEGER UTC epoch milliseconds. ID nghiệp vụ TEXT ổn định; không sử dụng vị trí trong mảng hay tên làm khóa. Giữ một tài khoản cục bộ duy nhất. Không lưu dữ liệu xác thực.

| Bảng | Khóa và trách nhiệm |
|---|---|
| app_settings | PK key; timezone (mặc định Asia/Ho_Chi_Minh) và appearance được kiểm tra theo kiểu, không phải kho JSON tùy ý. |
| facebook_accounts | PK id=1; nhãn/browser. Sự tồn tại của dòng này không xác nhận đăng nhập. |
| group_categories | PK id; tên, nhãn ngắn, màu, thứ tự. Xóa loại đặt FK nhóm thành NULL. |
| facebook_groups | PK id; canonical_url UNIQUE; FK tài khoản/danh mục, lựa chọn, metadata và archived_at. Nhóm archived bị ẩn; URL vẫn được giữ để không tái sử dụng nhầm danh tính. |
| templates | PK id; tên, nội dung, loại, thứ tự. Cho phép hai mẫu cùng tên. |
| posts | PK id; FK mẫu có thể NULL, nội dung độc lập, draft/archived. Unique index một phần cho bản đang soạn. |
| post_images | PK id; FK bài CASCADE; UNIQUE(post_id, position); asset_key, tên gốc, kích thước và MIME. Xóa liên kết không xóa file. |
| schedules | PK id; FK bài SET NULL từ migration 9; due_at + timezone IANA; trạng thái và snapshot nội dung/ảnh. |
| schedule_groups | PK(schedule_id,group_id); UNIQUE(schedule_id,position); lịch xóa cascade liên kết, nhóm không bị xóa theo. |
| runs | PK id; UNIQUE(schedule_id) chống tạo hai lượt; FK bài nguồn SET NULL. Snapshot độc lập với bài và lịch. |
| run_targets | PK id; FK lượt/nhóm; UNIQUE theo vị trí hoặc URL trong lượt; tên và URL snapshot, trạng thái, số lần thử, thời điểm chuẩn bị và xác nhận riêng. |
| activity_logs | PK số nguyên; target chỉ hợp lệ cùng run, FK ghép xác minh đúng cặp. Lý do/sự kiện là mã; không chứa dữ liệu trình duyệt. |
| post_groups | PK ghép (post_id, group_id); danh sách nhóm riêng cho từng bài, theo position. |
| chrome_joined_groups | PK group_id; nguồn người dùng xác nhận và thời điểm quan sát qua Chrome. |
| execution_steps | Nhật ký chẩn đoán theo lượt, đích và lần thử; xem phần chế độ đăng. |
| schema_migrations | PK version; dòng 1/schema mô tả DDL; dòng 2/legacy_json hoặc fresh_install xác nhận khởi tạo dữ liệu. Chỉ tạo một dấu nhập. |

```mermaid
erDiagram
  facebook_accounts ||--o{ facebook_groups : "quản lý"
  group_categories o|--o{ facebook_groups : "phân loại"
  templates o|--o{ posts : "nguồn mẫu"
  posts ||--o{ post_images : "sắp thứ tự"
  posts ||--o{ post_groups : "chọn"
  facebook_groups ||--o{ post_groups : "đích"
  facebook_groups ||--o| chrome_joined_groups : "đã quan sát"
  posts o|--o{ schedules : "nguồn"
  schedules ||--|{ schedule_groups : "chọn"
  facebook_groups ||--o{ schedule_groups : "đích"
  schedules o|--o| runs : "tạo tối đa một lượt"
  posts o|--o{ runs : "nguồn"
  facebook_accounts ||--o{ runs : "quản lý"
  runs ||--|{ run_targets : "chụp đích"
  run_targets ||--o{ execution_steps : "ghi bước thực thi"
  facebook_groups o|--o{ run_targets : "nguồn"
  runs o|--o{ activity_logs : "ghi nhật ký"
  run_targets o|--o{ activity_logs : "ghi nhật ký"
```

Dấu 1 đại diện schema ban đầu; dấu 2 ghi cách khởi tạo dữ liệu (legacy_json hoặc fresh_install), không phải một lần nhập mỗi khi mở. Các dấu 3–9 lần lượt là post_groups, chrome_joined_groups, publish, execution_steps, reconcile, submit_clicked và detachable_posts. Dấu 10 mở rộng hàng đợi trình duyệt, dấu 11 giữ lịch sử hủy và dấu 12 ghi thông tin dừng. Dấu 13 bổ sung `expected_page_id` cho lịch và lượt đăng; dữ liệu cũ giữ NULL.

Kiểm tra trên bản sao ở chế độ chỉ đọc, ví dụ bằng sqlite3 nếu đã cài:

```sql
PRAGMA integrity_check;
PRAGMA foreign_key_check;
SELECT version,name,source_kind FROM schema_migrations ORDER BY version;
```

Kết quả mong đợi: integrity_check trả ok, foreign_key_check không có dòng lỗi, phiên bản lớn nhất là 13.

## Quy tắc lưu trữ chung

Migration 10 thêm `post_delay` cho lịch và lượt (mặc định 180 giây), cùng ba bảng hàng đợi trình duyệt. `runs.post_delay` bất biến; chỉnh lịch không đổi lượt đã sinh. Khoảng nghỉ đăng tính từ lúc lưu kết quả gửi và giữ bằng `post_after`. Gia nhập không dùng `post_after`, `join_after` hay `delay_seconds`; hai trường gia nhập cũ được giữ để bảo toàn dữ liệu. Migration 11 lưu mục đã hủy theo lượt và giữ khóa chống trùng cho mục chưa hủy. Migration 12 bổ sung nguồn, lý do, thời điểm tạm dừng lượt gia nhập và nguồn chặn tài khoản; dữ liệu cũ không được gán suy đoán.

Tác vụ gia nhập khóa chính theo lượt và URL, chống trùng theo Page ID và URL chuẩn hóa cho mục chưa hủy. ID nhập chỉ dùng đối chiếu với tín hiệu danh tính rõ ràng ở phần đầu trang Facebook; không đọc ID trong bài viết. Đối chiếu lại URL và Page trước khi bấm. Lượt cũ không ràng buộc Page không thể tiếp tục. Phiên xử lý dùng cùng khóa trình duyệt với worker đăng và updater. Trước khi bấm, đánh dấu `sending`; nếu gián đoạn sau dấu này, chuyển thành `unknown`, không tự gửi lại. Không lưu cookie, HTML hay thông tin phiên. Tab thực thi do tool mở được đóng sau khi ghi kết quả; tab chuẩn bị thành công được giữ để người dùng tự đăng.

- **Hai lần chụp khác nhau.** Khi lưu lịch, sao chép văn bản và metadata ảnh đã sắp thứ tự vào lịch. Chỉ thao tác lưu/chỉnh lịch mới chụp lại. Khi tạo lượt, sao chép từ *lịch*, không đọc lại bài, và lấy tên/URL các nhóm của lịch trong cùng transaction. Trigger bảo vệ nội dung snapshot lượt và đích khỏi UPDATE.
- **Lưu trữ thay vì xóa nhóm.** Ưu tiên lưu trữ nếu chỉ cần ẩn nhóm. Trigger từ chối lưu trữ nhóm còn thuộc lịch scheduled hoặc missed; phải sửa/hủy lịch trước. Xóa vĩnh viễn qua nghiệp vụ riêng và không xóa bản chụp lịch sử.
- **Xác nhận thủ công.** prepared không phải confirmed_posted. Khi người dùng xác nhận, ứng dụng cập nhật trạng thái và confirmed_at; trigger ghi activity_logs với actor=user trong cùng giao dịch. Xác nhận không gửi lại bài và không chứng minh Facebook đã duyệt.
- **Ảnh bất biến.** Sao chép ảnh đã kiểm tra vào tệp tạm dưới media, kiểm tra lại, dùng khóa SHA-256 từ nội dung. Tạo tên cuối bằng hard link độc quyền trong cùng thư mục (cần hệ thống tệp hỗ trợ, ví dụ NTFS), không ghi đè tệp cũ. Tên cuối do main sinh từ khóa và MIME, không ghép tên người dùng vào đường dẫn. Không tự dọn asset, kể cả sau rollback hoặc xóa liên kết. Không quét ổ đĩa tìm ảnh khi nhập JSON.
- **Quyền truy cập.** Connection, repository và service chạy trong main. Chỉ cho IPC từ main frame của cửa sổ cục bộ. Renderer nhận API theo chức năng, không nhận kết nối/SQL. Bộ chuẩn hóa kiểm tra input; SQL dùng tham số bind, tên bảng/cột chỉ đến từ mapping tĩnh.
- **Khởi tạo.** WAL, foreign_keys, synchronous=FULL và busy_timeout hữu hạn. Schema + nhập + đối soát + dấu nhập trong cùng transaction: không tồn tại trạng thái hợp lệ “đã nhập một nửa”. Khi mở lại DB có dấu nhập, không đọc lại JSON. Không quay lại dùng JSON để ghi khi SQLite bận hoặc lỗi.
- **Sao lưu và đối soát.** Đọc UTF-8 (chấp nhận BOM); sao lưu nguyên byte cả JSON và .bak có mặt trước khi phân tích. Đối chiếu toàn bộ mô hình chuẩn hóa đọc lại từ DB, bao gồm ID, thứ tự, nội dung, chọn nhóm và thiết lập, rồi chạy foreign_key_check và integrity_check. Trùng ID/URL, quan hệ không rõ, dữ liệu lạ hoặc hỏng đều không tự gộp/bỏ.


## Bài viết và nhóm đích riêng

Migration phiên bản 3 ([DDL](../electron/storage/post-groups.sql)) không sửa schema hoặc migration nhập JSON đã phát hành. Migration tạo bảng STRICT `post_groups`:
- `post_id TEXT NOT NULL` FK tới `posts(id)`, ON DELETE CASCADE.
- `group_id TEXT NOT NULL` FK tới `facebook_groups(id)`, ON DELETE RESTRICT.
- `position INTEGER NOT NULL CHECK(position >= 0)`; PK ghép `(post_id,group_id)`, UNIQUE `(post_id,position)`; index `group_id`.
- Trong cùng transaction, sao chép nhóm mặc định đang hoạt động vào bài có `is_current=1` theo `position,id`. Dấu phiên bản ngăn chạy lại. Lưu trữ nhóm không xóa liên kết.

Bài mới sao chép nhóm mặc định một lần; nhân bản sao chép liên kết nhóm/ảnh và dùng chung asset bất biến, không sao chép lịch/lượt. Quy trình chuẩn bị nhận ID, đọc nội dung, ảnh và nhóm từ SQLite trong main; không nhận URL/đường dẫn tùy ý từ lệnh chạy renderer. Nhóm đã lưu trữ được bỏ qua. `schedule_groups` và snapshot lịch/lượt không thay đổi. Lưu trữ bài không xóa dữ liệu; khôi phục trước khi sửa. Renderer giữ hàng đợi **lưu dữ liệu** theo ID, không phải hàng đợi chuẩn bị hay scheduler.


## Hàng đợi và lịch sử

Hàng đợi dùng `runs`, `run_targets` và `activity_logs`. Main đọc bài đã lưu, yêu cầu xác nhận nếu có nhóm bị loại, rồi ghi bản chụp và các đích trong một giao dịch. Lượt đang chờ/chạy/tạm dừng của cùng bài hoặc lượt tạo trong 2 giây gần nhất được mở lại thay vì tạo trùng. Sau khi lượt kết thúc và qua khoảng chống bấm lặp, người dùng có thể chủ động tạo lượt mới. Bộ lập lịch gọi `enqueueSchedule` và đánh thức cùng Worker; bản chụp đến từ lịch, còn `UNIQUE(schedule_id)` bảo đảm mỗi lịch sinh tối đa một lượt.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: Worker nhận và tăng số lần thử
  queued --> cancelled: Hủy nhóm chưa chạy
  running --> prepared: Điền xong ở chế độ chỉ chuẩn bị
  running --> sending: Ghi dấu trước khi gọi click
  sending --> submit_clicked: Có tín hiệu kết thúc sau click
  sending --> unknown: Click lỗi hoặc gián đoạn
  unknown --> confirmed_posted: Người dùng đã đối soát
  unknown --> queued: Người dùng đã kiểm tra và chủ động thử lại
  running --> failed: Lỗi xác định
  running --> interrupted: Mất phiên hoặc gián đoạn
  failed --> queued: Người dùng thử lại
  interrupted --> queued: Người dùng đã kiểm tra và thử lại
  prepared --> confirmed_posted: Người dùng xác nhận
```

- **Lượt:** queued → running khi nhận tác vụ. Paused ngăn nhận nhóm mới; nhóm đang chạy vẫn được phép kết thúc. Tiếp tục xử lý nhóm còn queued. Thử lại là quyết định chủ động tiếp tục lượt, nhưng chỉ các target đã chọn mới được chuyển từ lỗi/gián đoạn sang queued; các target vốn đã queued vẫn chờ theo thứ tự. Hủy chỉ chuyển nhóm đang chờ sang cancelled.
- **Tổng hợp khi không còn nhóm chạy/chờ:** có gián đoạn chưa xử lý → interrupted; tất cả đã được xử lý thành công theo chế độ hoặc xác nhận → completed (không đồng nghĩa đã xuất bản); có ít nhất một nhóm thành công nhưng còn lỗi/hủy → partial_failed; không có thành công và có lỗi → failed; còn lại → cancelled. Hoàn tất chuẩn bị không xác nhận kết quả đăng.
- **Khởi động lại:** các lượt chưa xong được giữ lại, nhóm running chuyển interrupted; nhóm queued không tự mở tab, các nhóm prepared, confirmed_posted và submit_clicked giữ nguyên; nhóm sending chuyển unknown. Nếu gián đoạn xảy ra giữa điền và commit thì không thể biết chắc tab đã được điền; phải kiểm tra trước khi thử lại. Không có cam kết xử lý đúng một lần ở Facebook.
- **Lưu trữ:** claim, hoàn tất, thử lại, hủy và log được ghi trong transaction riêng, không giữ transaction khi chờ trình duyệt. Xác nhận thủ công dùng trigger hiện có và không tạo log lần hai. Lỗi ảnh ghi mã image_unavailable trên target; nhật ký giữ mã fill_failed theo CHECK cũ. Không ghi exception thô. Nếu SQLite lỗi khi worker ghi kết quả, worker dừng và UI báo lỗi; khởi động lại để phục hồi nhóm đang chạy.


## Lịch một lần và thống kê

`schedules` giữ tiêu đề, nội dung, danh sách ảnh theo thứ tự và `due_at` là UTC epoch milliseconds; `schedule_groups` giữ danh sách ID nhóm theo thứ tự. Múi giờ mặc định lấy từ thiết lập (Asia/Ho_Chi_Minh), giữ riêng cho từng lịch. Chỉnh giờ không đọc lại bài nguồn; sửa văn bản/nhóm hoặc chọn thay ảnh mới cập nhật chính lịch. Tên hiển thị nhóm có thể đổi theo danh bạ; không cho đổi URL nhóm đang thuộc lịch scheduled/missed để tránh đổi đích ngầm. Khi dispatch, `run_targets` chụp tên/URL thực tế và không còn phụ thuộc thay đổi sau đó.

Scheduler hoạt động trong Electron Main sau mở SQLite/migration, kiểm tra mỗi 5 giây, không có timer/thẩm quyền từ renderer. Ở khởi động, khi máy hoạt động lại (Electron powerMonitor), hoặc khi hai tick cách nhau hơn 20 giây, mọi lịch scheduled có due_at <= thời điểm kiểm tra trở thành missed. Ở tick bình thường, lịch đến hạn được kiểm tra ảnh/nhóm; nếu không hợp lệ, chuyển missed, báo lý do và yêu cầu sửa hoặc bỏ qua. Lỗi SQLite khi tạo lượt rollback toàn bộ, lịch vẫn scheduled để kiểm tra lại. Không tự chạy lịch missed.

Queue Service tạo snapshot từ lịch, target, dấu dispatched và sự kiện trong một transaction; chỉ sau commit scheduler mới đánh thức Worker. UNIQUE(schedule_id) và điều kiện trạng thái bảo vệ chống trùng. Chuẩn bị ngay chỉ áp dụng cho missed; bỏ qua chuyển cancelled. Lịch dispatched không sửa/hủy từ trang lịch; thao tác trên Hàng đợi. Nếu browser chưa sẵn sàng, Worker tạm dừng lượt theo quy tắc hàng đợi. Mặc định chỉ chuẩn bị; xem chế độ đăng ở cuối tài liệu.

Dashboard: số nhóm/bài/mẫu/lịch/lượt là số hiện tại. Số chuẩn bị và xác nhận dựa trên prepared_at/confirmed_at, số đã bấm Đăng, kết quả cũ, chưa rõ và lỗi lấy từ activity_logs, chỉ tính sự kiện có target_id. Thẻ đếm target khác nhau trong khoảng 7/30 ngày, tính cả hôm nay theo múi giờ ứng dụng. Cột từng ngày đếm target khác nhau trong ngày; một target có lỗi nhiều ngày có thể xuất hiện ở nhiều cột, vì vậy tổng các cột lỗi có thể lớn hơn thẻ tổng. Dữ liệu chuẩn bị không bị mất khi xác nhận đăng.


## Nhập danh bạ nhóm

Nguồn: CSV UTF-8 có hàng tiêu đề `name,url,group_id,joined_at` (thiếu cột tùy chọn được phép), JSON mảng nhóm hoặc object `groups`, `groups_joined`, `groups_you_have_joined`, `group_memberships`, TXT/dán một URL mỗi dòng. Hỗ trợ BOM. JSON chưa nhận diện thì từ chối, không quét ZIP, bản xuất toàn bộ hay nội dung ngoài danh sách đã chọn. Các dạng wrapper là bộ tương thích có điều kiện, **chưa được xác minh với bản xuất thực tế của tài khoản**. Một timestamp chung không được coi là thời điểm tham gia.

Xem trước, xác nhận rồi ghi toàn bộ lô trong một transaction do Node worker thread cục bộ thực hiện; Main giữ kiểm tra nguồn IPC và hộp thoại tệp. Chỉ một bản xem trước hoạt động. Giới hạn 10 MB/20.000 dòng, không hỗ trợ hủy giữa lúc ghi dữ liệu. Có thể xuất báo cáo JSON cho bản ghi thiếu định danh để điền URL và nhập lại. Khi đóng ứng dụng, bản xem trước trong bộ nhớ mất nếu chưa xuất. Không gọi Facebook, không xác minh tư cách thành viên.

Đối chiếu canonical_url và ID số đáng tin cậy; không đối chiếu tên, không tự tạo URL từ tên/ID. ID đơn lẻ chỉ đối chiếu với một nhóm đã có URL; nhóm mới thiếu URL chờ bổ sung. Không đổi URL hoặc ID nội bộ khi nhập, không đổi danh mục/lựa chọn/lưu trữ. Nhóm mới có selected=0. Import chỉ cập nhật tên/ID có trong nguồn và dấu thời gian tạo/sửa chuẩn. Ngày tham gia và thời gian của lô xem trong báo cáo, không phải cột riêng trong SQLite.

Không có migration. Có thể đề xuất sau nếu cần lưu lâu dài: metadata nguồn nhập, thời điểm nhập gần nhất và ngày tham gia có nguồn rõ ràng, cùng danh sách chờ có thể phục hồi. Không dùng các cột hiện tại cho các ý nghĩa khác.

Danh bạ truy vấn theo trang 50/100, có account_id/archived_at để tận dụng chỉ mục groups_active, sắp xếp position/id. Tìm chứa có bỏ dấu cần quét tập lọc, chạy qua luồng xử lý riêng cùng các thao tác lô; không dùng chỉ mục tìm kiếm toàn văn (FTS). Thao tác một nhóm không tải lại danh bạ đầy đủ. Lựa chọn tác vụ lô, lựa chọn mặc định và liên kết post_groups/schedule_groups là riêng biệt. Lưu trữ theo lô là nguyên tử và giữ bảo vệ lịch đang chờ.


## Xóa dữ liệu và bảo toàn lịch sử

| Trang | Thao tác thông thường | Quy tắc hiện tại |
|---|---|---|
| Tổng quan | Xem thống kê, không xóa | Không thêm xóa từ thống kê. |
| Nhóm Facebook | Lưu trữ theo nhóm/lô, khôi phục; xóa danh mục | Xóa vĩnh viễn nhóm hoạt động hoặc đã lưu trữ, từng nhóm/lô. Chặn nếu còn liên kết bài, lịch hoặc tác vụ chờ/đang chạy/gián đoạn. Đích lịch sử giữ nguyên snapshot, group_id có thể thành NULL. Xóa danh mục trả nhóm về chưa phân loại qua FK. |
| Bài viết | Lưu trữ, khôi phục; bỏ liên kết ảnh trong trình soạn | Xóa từng bài/lô kể cả bản lưu trữ khi không còn lịch scheduled/missed hoặc lượt chưa kết thúc/chưa rõ kết quả. Lịch cancelled hoặc dispatched có lượt đã kết thúc được giữ, post_id thành NULL. Liên kết ảnh/nhóm của bài bị xóa theo CASCADE; source_post_id của lượt thành NULL, snapshot, kết quả, log và tệp ảnh giữ nguyên. |
| Mẫu nội dung | Xóa mẫu có xác nhận | Xóa theo ID; FK nguồn mẫu trong bài thành NULL. Nội dung đã sao chép vẫn còn. |
| Lịch đăng | Hủy hoặc bỏ qua, giữ snapshot | Xóa lịch scheduled/missed/cancelled chưa sinh lượt; schedule_groups theo CASCADE. Chặn dispatched/đã có run, kể cả lượt đã xong. |
| Hàng đợi | Hủy tác vụ chưa chạy, tạm dừng và thử lại | Giữ nguyên; không thêm xóa lượt hoặc tác vụ. |
| Lịch sử | Đọc snapshot và xác nhận đã đăng | Không xóa. |
| Cài đặt | Thiết lập cục bộ, không xóa | Không thêm đặt lại hoặc dọn dữ liệu. |

Một transaction cho mỗi yêu cầu xóa. Bản ghi bị ràng buộc hoặc không còn tồn tại được báo riêng; chỉ xóa mục hợp lệ. Lỗi SQLite bất ngờ rollback tất cả thay đổi của lô. Không ngắt thao tác Facebook, không xóa tệp media hoặc rời nhóm Facebook. Nhóm đã bị xóa khỏi danh bạ không còn khả dụng để thử lại, nhưng snapshot lịch sử vẫn đọc được.

Migration 9 chỉ thay liên kết schedules.post_id bằng FK nullable ON DELETE SET NULL, giữ nguyên ID lịch, schedule_groups, runs.schedule_id và các trigger snapshot. Thêm/copy/drop/rename cột trong transaction hiện có, luôn bật foreign_keys, không drop bảng cha nên không kích hoạt CASCADE xóa nhóm lịch. Quy tắc xóa chặn cả lượt thủ công và lượt từ lịch có trạng thái queued/running/paused/interrupted hoặc đích queued/running/sending/interrupted/unknown; lịch dispatched thiếu lượt cũng bị chặn để kiểm tra dữ liệu. Việc xóa bài không thay đổi thống kê lượt hoặc kết quả cũ.

### Đề xuất dọn lịch sử — chưa triển khai, cần duyệt riêng

1. Xem trước theo ID lượt hoặc khoảng ngày kết thúc trong múi giờ ứng dụng. Chỉ đưa lượt thủ công đã kết thúc, không có tác vụ chờ/chạy/gián đoạn/chưa rõ kết quả vào diện xóa. Giữ toàn bộ lượt có schedule_id để không làm mất liên kết và dấu chống sinh lượt trùng. Tùy chọn an toàn hơn là chỉ lọc/ẩn các lượt cũ trong giao diện, không hủy dữ liệu.
2. Nếu duyệt xóa thật, báo trước số lượt, tác vụ, xác nhận và sự kiện sẽ mất; kiểm tra điều kiện lại trong cùng transaction. Xóa activity_logs tham chiếu lượt/đích trước, rồi run_targets, cuối cùng runs. Không chỉnh lịch, không xóa ảnh. FK RESTRICT và trigger snapshot tiếp tục bật.
3. Dashboard suy ra số đã chuẩn bị/xác nhận từ run_targets và lỗi từ activity_logs; xóa làm giảm số liệu quá khứ, thay đổi biểu đồ và hoạt động gần đây. Số lịch và lượt hoạt động không bị sửa. Nếu cần số liệu lịch sử không đổi, ưu tiên không xóa; một giải pháp lưu tổng riêng sẽ cần thiết kế/migration được duyệt trước.


## Lấy nhóm từ Chrome

Mở Chrome bằng kết nối Facebook của ứng dụng; tự đăng nhập, chọn Profile/Fanpage, mở danh sách nhóm đã tham gia. Trong Nhóm Facebook, chọn **Lấy nhóm từ Chrome**, chọn tab theo tiêu đề/địa chỉ, điền tên nguồn đang hoạt động và chọn **Bắt đầu đọc**. Chỉ chạy trên Facebook khi việc thu thập tự động nằm trong phạm vi Meta cho phép. Không dùng phiên Chrome ngoài ứng dụng hoặc Edge.

Vùng đọc phải có nhãn hoặc tiêu đề rõ nghĩa “nhóm đã tham gia”. Riêng tại đường dẫn `/groups/joins/`, bộ đọc dùng tiêu đề đầy đủ như “Tất cả các nhóm bạn đã tham gia” cùng vùng nội dung tương ứng để hỗ trợ lưới thẻ không có role danh sách. Thanh bên, điều hướng và các vùng gợi ý riêng không được nhập. Bộ đọc có thời gian chờ nội dung tải, không quét toàn trang, không gọi API nội bộ và không tự chuyển danh tính. Nếu nhận diện thất bại, hộp thoại cho biết tiêu đề/đường dẫn tab (không có query string), tiêu đề nhận diện, số vùng ứng viên và lý do loại; không gửi HTML, dữ liệu phiên hay danh sách tên nhóm trong chẩn đoán. Các quy tắc có kiểm thử bằng trang mô phỏng; điều đó không bảo đảm tương thích với mọi giao diện Facebook thật. Phiên hoàn thiện tài liệu không mở phiên Facebook thật. Tín hiệu tài khoản được so sánh trong phiên nhưng không xác minh Page ID, và thay đổi không phản ánh trên giao diện có thể không được phát hiện. Không đổi danh tính trong khi đọc.

Mỗi đợt tối đa 75 nhóm đã được chuẩn hóa được ghi bằng cơ chế import hiện có. Nhóm mới không được chọn mặc định; nhóm cũ không bị đổi tên, URL, danh mục, trạng thái lưu trữ hoặc lựa chọn. Migration 4 thêm một bảng chrome_joined_groups tham chiếu nhóm, lưu nhãn nguồn người dùng xác nhận gần nhất và thời điểm quan sát. Bộ lọc **Nhóm tham gia** là các nhóm đã quan sát qua luồng này, không phải danh sách thành viên được Facebook xác minh, cũng không tách thành hệ thống nhiều tài khoản.

Collector giữ quyền trình duyệt độc quyền, không giành quyền khi Worker đang chạy; Worker tiếp tục xử lý hàng đợi sau khi quyền được trả. Bấm **Dừng** không đóng tab; một đợt đang commit có thể kết thúc, các đợt đã ghi vẫn giữ. Dừng sau nhiều lần không có dữ liệu mới, tối đa 15 phút cho một lượt thông thường; không coi đó là cuối danh sách hoặc đã lấy đủ. Không bấm nút tải thêm, không vượt giới hạn hoặc xác minh.

## Chế độ đăng lên Facebook

Migration 5 bổ sung `mode` cho lịch và lượt. Giá trị mặc định `prepare` bảo toàn quyền của mọi lịch/lượt cũ. Lịch đặt rõ `publish` chuyển chế độ cùng snapshot vào lượt khi đến hạn; lịch bị lỡ không tự chạy bù. Bản chụp và chế độ của lượt đã tạo không đổi.

Với lượt đăng, Worker ghi `sending` và `submitted_at` trong transaction **trước** thao tác click. Worker đối chiếu Page đã chốt ngay trước submit. Sau click, adapter chờ thông báo kết quả mới và hộp thoại đóng đối với tín hiệu thành công/chờ duyệt. Chỉ sau đó Worker mới ghi kết quả và đóng tab. Nếu hết thời gian mà chưa đủ bằng chứng, kết quả là `unknown`, tạm dừng lượt và giữ tab để kiểm tra. Nếu click báo lỗi hoặc ứng dụng tắt khi đích còn `sending`, kết quả là `unknown`, không tự gửi lại. Khi ghi lỗi gia nhập, `checking` là trước click và được kết thúc bằng lỗi; `sending` có thể đã gửi nên chuyển `unknown`. Migration 8 bổ sung submit_clicked và giữ nguyên kết quả lịch sử, bao gồm published, pending_review và unknown cũ. Luồng hiện tại có thể ghi `pending_review` nếu có tín hiệu rõ ràng; không ghi `published` chỉ dựa vào click. Các đích đã click không được đưa lại vào hàng đợi.

Luồng đăng chuyển các tệp từ snapshot vào trình soạn, không xác minh số lượng ảnh trước khi đăng và không yêu cầu tín hiệu tải xong. Nếu thao tác chuyển tệp thất bại, giao diện báo lỗi tải, hoặc tín hiệu đang tải không hết trong thời hạn chờ, ứng dụng không bấm Đăng. Nếu không có tín hiệu đang tải hoặc lỗi rõ ràng, ứng dụng kiểm tra lại nhóm, nội dung và nút Đăng trước khi gửi. Nút Đăng khả dụng không phải bằng chứng số ảnh đã tải lên. Chế độ chỉ chuẩn bị không tự gửi bài.
Migration 6 lưu nhật ký từng bước theo lượt, đích và số lần thử. Trong Hàng đợi/Lịch sử, mở **Chẩn đoán gửi** của đích để xem chế độ mà Worker đọc, nhánh adapter, bước chờ, lý do dừng và dấu đã bắt đầu gọi click. Cấu trúc chẩn đoán chỉ giữ role/quy tắc nhãn, số phần tử, trạng thái hiển thị/khả dụng hoặc số ảnh và tín hiệu tải; không giữ HTML, nội dung bài, đường dẫn ảnh hay thông tin phiên đăng nhập. Nhấn Đăng khi có lượt Chỉ chuẩn bị đang hoạt động không đổi quyền của lượt cũ: ứng dụng báo xung đột và mở lượt hiện có.

Migration 7 cho phép xác nhận một đích chưa rõ kết quả mà không tạo dấu đã chuẩn bị giả. Nhật ký lưu actor=user và thời điểm xác nhận; không gửi lại bài.
