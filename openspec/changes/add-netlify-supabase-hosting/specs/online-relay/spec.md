# online-relay Specification

## Purpose

Phần máy chủ thi trên Supabase, có cùng API `/v1` với relay Docker (spec `relay-api`).

## ADDED Requirements

### Requirement: Cùng hợp đồng với relay
Phần máy chủ trên Supabase SHALL trả cùng mã HTTP, thân, header và CORS như spec `relay-api` cho cùng yêu cầu, trừ các điểm lệch nêu trong spec này.

Giới hạn thời gian nhận yêu cầu và số kết nối do nền tảng quyết định, không theo `requestTimeout`, `headersTimeout` và 1000 kết nối của relay. Cấu hình nằm ở biến môi trường của cổng và bảng `limits`, không theo bảng biến của relay.

#### Scenario: Một lượt thi trọn vẹn
- **WHEN** app cũ tạo phiên, học sinh nộp, giáo viên kéo, ack, công bố, đóng rồi xóa
- **THEN** mọi mã và thân giống khi dùng relay Docker

#### Scenario: Thân đúng giới hạn
- **WHEN** thân đề đúng 2 MiB, thân bài thi đúng 64 KiB hoặc thân ảnh quét đúng 128 KiB
- **THEN** được nhận; thêm một byte thì 413 `too_large`

#### Scenario: Origin của app desktop
- **WHEN** preflight từ `app://vietexam` đã có trong danh sách
- **THEN** 204 kèm header CORS; origin ngoài danh sách không có `access-control-allow-origin`

### Requirement: Chỉ nhận yêu cầu từ cổng
Edge Function SHALL từ chối yêu cầu không có chữ ký hợp lệ của cổng bằng 404 `not_found` trước khi truy cập cơ sở dữ liệu.

#### Scenario: Chữ ký hợp lệ
- **WHEN** chữ ký đúng và chưa quá 60 giây
- **THEN** yêu cầu được xử lý

#### Scenario: Chữ ký quá hạn
- **WHEN** chữ ký cũ hơn 60 giây
- **THEN** 404 `not_found`

#### Scenario: Gọi thẳng Supabase
- **WHEN** gọi địa chỉ Supabase, tự thêm `X-Forwarded-For`, không có chữ ký
- **THEN** 404 `not_found` và không có truy vấn cơ sở dữ liệu

### Requirement: Quyền truy cập dữ liệu
Chỉ vai trò của Edge Function SHALL gọi được các hàm SQL đã liệt kê; `anon`, `authenticated` và `PUBLIC` SHALL NOT có quyền nào trên schema `relay`.

#### Scenario: Edge Function
- **WHEN** vai trò `relay_fn` gọi hàm nộp bài
- **THEN** hàm chạy được

#### Scenario: Vai trò công khai
- **WHEN** `anon` hoặc `authenticated` đọc bảng hoặc gọi hàm trong schema `relay`
- **THEN** bị từ chối quyền

#### Scenario: Edge Function đọc thẳng bảng
- **WHEN** vai trò `relay_fn` chạy `SELECT` trên `attempts`
- **THEN** bị từ chối quyền

### Requirement: Máy chủ không có khóa
Phần máy chủ SHALL chỉ nhận và lưu bản mã, băm của mã giáo viên và dữ liệu điều phối; SHALL NOT nhận khóa giải mã.

#### Scenario: Xem dữ liệu đã lưu
- **WHEN** đọc mọi bảng sau một lượt thi có mã học sinh và đáp án biết trước
- **THEN** không thấy mã học sinh, đáp án, khóa hay mã giáo viên dạng gốc

#### Scenario: Link có khóa
- **WHEN** học sinh mở link có `#k=`
- **THEN** không yêu cầu nào tới máy chủ chứa khóa

#### Scenario: Thân không phải bản mã
- **WHEN** gửi đề dạng JSON chưa mã hóa vào `exam_ciphertext`
- **THEN** 400 `invalid_request` và không lưu gì

### Requirement: Nộp bài nguyên tử
Việc so `seq`, kiểm hạn, tăng `rev` và lưu bài SHALL xảy ra trong một giao dịch có khóa dòng phiên.

#### Scenario: Hai bản gửi đồng thời
- **WHEN** seq 5 và seq 6 của cùng lượt đến cùng lúc
- **THEN** bản lưu cuối là seq 6

#### Scenario: Lượt cuối cùng còn chỗ
- **WHEN** đã có 199 lượt và hai lượt mới đến cùng lúc
- **THEN** đúng một lượt được lưu, lượt kia nhận 429 `rate_limited`

#### Scenario: Lỗi giữa chừng
- **WHEN** giao dịch lỗi sau khi tăng `rev`
- **THEN** không thay đổi nào được giữ và khách nhận 500 `internal`

### Requirement: Giới hạn tốc độ dùng chung
Các hạn tốc độ của spec `relay-api` SHALL được đếm trong cơ sở dữ liệu, dùng chung cho mọi bản chạy của hàm, và IP SHALL chỉ được lưu dưới dạng HMAC tối đa một giờ cộng một chu kỳ dọn.

#### Scenario: Nhiều bản chạy
- **WHEN** 120 lần nộp của một lượt trong một phút được chia cho hai bản chạy của hàm
- **THEN** đều được nhận; lần 121 nhận 429 `rate_limited`

#### Scenario: Cửa sổ mới
- **WHEN** đủ 60 giây từ lần gọi đầu của cửa sổ
- **THEN** bộ đếm bắt đầu lại

#### Scenario: Quá hạn tạo phiên
- **WHEN** một IP tạo phiên thứ 21 trong một giờ
- **THEN** 429 `rate_limited`

### Requirement: Hạn mức dung lượng
Tổng byte bản mã SHALL không vượt giá trị đã cấu hình, mặc định 262144000 byte, và vượt thì trả 507 `storage_full`.

#### Scenario: Vừa đủ
- **WHEN** bài mới làm tổng byte bằng đúng hạn
- **THEN** được lưu

#### Scenario: Vượt một byte
- **WHEN** bài mới làm tổng vượt hạn một byte
- **THEN** 507 `storage_full` và bản cũ còn nguyên

#### Scenario: Giải phóng
- **WHEN** ack, xóa hoặc hết hạn làm giảm tổng byte
- **THEN** nộp lại được

### Requirement: Đếm trực tiếp theo đoạn
Luồng đếm SHALL gửi số đếm ngay khi nối và trong vòng 3 giây sau khi có bài được lưu; mỗi đoạn SHALL dừng trước giới hạn của nền tảng. Như relay hiện tại, luồng đọc chậm (hơn 64 KiB chờ gửi) SHALL bị ngắt thay vì đệm thêm.

Nhiều bài được lưu sát nhau có thể gộp thành một sự kiện. Dòng chú thích giữ kết nối không phải sự kiện.

#### Scenario: Có bài mới
- **WHEN** một bài được lưu khi giáo viên đang nối
- **THEN** trong 3 giây có sự kiện với số đếm mới

#### Scenario: Bài đến giữa hai đoạn
- **WHEN** bài được lưu sau khi đoạn trước dừng và trước khi đoạn sau bắt đầu
- **THEN** đoạn sau gửi số đếm đã gồm bài đó

#### Scenario: Người đọc ngừng đọc
- **WHEN** hơn 64 KiB đang chờ gửi trên một luồng và có sự kiện mới
- **THEN** luồng đó bị ngắt; các luồng khác vẫn nhận sự kiện

#### Scenario: Luồng thứ sáu
- **WHEN** phiên đang có 5 luồng còn hiệu lực
- **THEN** luồng mới nhận 429 `rate_limited`; chỗ của luồng rớt được trả lại trong 30 giây

### Requirement: Xóa dữ liệu hết hạn
Phiên quá 24 giờ SHALL không đọc được ngay lúc hết hạn và SHALL bị xóa khỏi bảng ở lần dọn kế tiếp, chạy mỗi phút.

Phần dữ liệu đã xóa còn trong trang cũ, WAL và bản sao lưu của nền tảng nằm ngoài cam kết này và phải được nêu ở trang quyền riêng tư.

#### Scenario: Dọn đúng hạn
- **WHEN** lần dọn chạy sau `expires_at`
- **THEN** phiên, bài, `seen` và chỗ SSE của phiên không còn trong bảng

#### Scenario: Đúng lúc hết hạn, chưa kịp dọn
- **WHEN** đọc phiên ở đúng `expires_at`
- **THEN** 404 `not_found`

#### Scenario: Lịch dọn bị ngừng
- **WHEN** project được mở lại sau khi tạm dừng
- **THEN** phiên hết hạn vẫn trả 404 và bị xóa ở lần dọn hoặc lần tạo phiên đầu tiên

### Requirement: Không ghi dữ liệu yêu cầu
Edge Function và hàm SQL SHALL NOT ghi thân, bản mã, mã phiên, mã lượt, mã giáo viên hay IP vào nhật ký.

#### Scenario: Nộp thành công
- **WHEN** nộp một bài
- **THEN** mã của hàm không ghi dòng nào

#### Scenario: Cơ sở dữ liệu báo lỗi
- **WHEN** câu lệnh SQL lỗi với tham số là bản mã
- **THEN** nhật ký chỉ có tên loại lỗi, không có tham số

#### Scenario: Kho đầy liên tục
- **WHEN** nhiều yêu cầu nhận 507 trong một phút trên cùng một bản chạy
- **THEN** `storage_full` được ghi tối đa một lần

### Requirement: Một bộ test cho hai máy chủ
Bộ test hợp đồng SHALL chạy cùng các kịch bản với relay và với phần máy chủ trên Supabase.

#### Scenario: Chạy với cả hai
- **WHEN** chạy bộ test lần lượt với hai đích tại máy
- **THEN** cả hai đạt cùng danh sách kịch bản

#### Scenario: Kịch bản bị bỏ qua
- **WHEN** một đích không chạy được một kịch bản
- **THEN** kết quả in tên và lý do bỏ qua, không tính là đạt

#### Scenario: Một đích trả khác
- **WHEN** một đích trả mã khác spec
- **THEN** bộ test thất bại
