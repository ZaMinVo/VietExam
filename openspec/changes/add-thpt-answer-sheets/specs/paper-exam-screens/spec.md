## ADDED Requirements

### Requirement: In phiếu theo mẫu
Màn in SHALL cho chọn phiếu 1–50 câu như hiện nay hoặc một trong bảy mẫu, ghi rõ số câu từng phần, và in đúng một tờ A4 ở tỉ lệ 100%.

#### Scenario: Chọn mẫu Toán
- **WHEN** chọn mẫu 51 và in
- **THEN** bản in là phiếu mẫu 51, có ô viết tay trên số báo danh và mã đề

### Requirement: Nhập đáp án tay
Giáo viên SHALL nhập đáp án ba phần cho từng mã đề 3 số; thiếu ô hoặc đáp án ngắn không hợp lệ thì MUST không lưu và chỉ rõ ô. Khi xóa mã đề đã có bài chấm, hộp xác nhận MUST cảnh báo rõ số bài bị ảnh hưởng; hủy thì không đổi dữ liệu.

#### Scenario: Thiếu một ý
- **WHEN** bỏ trống ý c của câu 2 phần II rồi lưu
- **THEN** không lưu, báo "Phần II câu 2 ý c"

#### Scenario: Trùng mã đề
- **WHEN** thêm mã đề đã có
- **THEN** không thêm, báo trùng

#### Scenario: Xóa mã đề đã có bài chấm
- **WHEN** bấm xóa một mã đề đã có 2 bài chấm
- **THEN** hộp xác nhận cảnh báo có 2 bài bị ảnh hưởng; bấm Hủy thì mã đề và điểm giữ nguyên

### Requirement: Quét và xem lại
Ô nghi ngờ MUST được giáo viên xác nhận trước khi chấm; phiếu khác mẫu của đề hoặc mã đề chưa có đáp án MUST bị chặn kèm lý do. Với mẫu có ô tự luận, giáo viên SHALL sửa hoặc nhập được điểm trên màn xem lại.

#### Scenario: Sai mẫu
- **WHEN** đề dùng mẫu 51 mà quét mẫu 52
- **THEN** không chấm, báo sai mẫu

#### Scenario: Quét lại cùng SBD
- **WHEN** SBD đã có kết quả
- **THEN** hỏi trước khi thay kết quả cũ

### Requirement: Báo khi khôi phục
Sau khi khôi phục (gộp hoặc thay thế), màn khôi phục MUST liệt kê tên các đề phiếu giấy không được nhập điểm vì mẫu hoặc đáp án trong tệp khác trên máy, và liệt kê tên đề kèm số bài trong tệp không được nhập vì trên máy đã có bài chấm. Bài giống hệt bài trên máy MUST không được tính. Trước khi thay thế, hộp xác nhận MUST nói rõ đề phiếu giấy chưa có kết quả và không có trong tệp sẽ bị xoá; với tệp version 1 thì nói đề phiếu giấy được giữ nguyên.

#### Scenario: Gộp có đề bị bỏ qua
- **WHEN** gộp một tệp có hai đề khác đáp án với bản trên máy
- **THEN** màn khôi phục hiện cảnh báo có tên hai đề đó

#### Scenario: Gộp có bài bị bỏ qua
- **WHEN** gộp một tệp có một đề khác đáp án, và một đề trùng đáp án mà máy đã có bài chấm còn tệp có hai bài khác
- **THEN** màn khôi phục hiện cả hai cảnh báo, cảnh báo thứ hai có tên đề và "2 bài"

#### Scenario: Gộp với các bài giống hệt
- **WHEN** gộp một tệp mà mọi bài chấm đều giống hệt bài trên máy
- **THEN** màn khôi phục không hiện cảnh báo nào về bài chấm

#### Scenario: Thay thế có bài bị bỏ qua
- **WHEN** thay thế bằng tệp có một đề đã có bài chấm trên máy mà khác đáp án, và một đề trùng đáp án còn tệp có hai bài khác
- **THEN** màn khôi phục hiện cả hai cảnh báo, cảnh báo thứ hai có tên đề và "2 bài"

#### Scenario: Xác nhận thay thế
- **WHEN** chọn thay thế bằng tệp version 2
- **THEN** hộp xác nhận nói đề phiếu giấy chưa có kết quả và không có trong tệp sẽ bị xoá

### Requirement: Đồng bộ khi khôi phục và mở nhiều thẻ
Trạng thái màn phiếu MUST gắn theo kho và đề (`id:templateId`): đổi kho, đổi đề, đổi mẫu hoặc xóa dữ liệu lớp sẽ xóa phiếu chờ cũ và không ghi lại điểm; Gộp vẫn giữ phiếu chờ. Đề đang mở bị xóa ở nơi khác MUST được báo cả khi nháp sạch. Nháp sạch cập nhật theo kho; nháp dở giữ nếu gốc không đổi, ngược lại báo và tải lại. Lưu/xóa mã đề, xóa điểm, xóa đề và kiểm trùng SBD MUST đối chiếu bản mới nhất trong giao dịch.

#### Scenario: Đổi kho, thay thế bỏ đề hoặc xóa đề ở thẻ khác
- **WHEN** đang có phiếu chờ, xem lại hoặc hộp trùng SBD ở đề A rồi đổi kho, thay thế bỏ đề A hoặc đề A bị xóa ở nơi khác
- **THEN** phiếu chờ và hộp hỏi cũ bị xóa; nếu đổi kho thì không báo "bị xóa"; nếu đề A bị xóa ở nơi khác thì báo tiếng Việt cả khi nháp sạch

#### Scenario: Xóa dữ liệu lớp khi còn phiếu chờ
- **WHEN** xóa dữ liệu lớp ở cùng thẻ hoặc thẻ khác trong lúc có phiếu chờ chấm hoặc phiên nhận ảnh đang mở
- **THEN** phiếu chờ bị bỏ và không ghi lại được điểm; mọi phiên nhận ảnh trên các thẻ đều được đóng trên máy chủ để điện thoại không gửi thêm ảnh; khôi phục kiểu gộp vẫn giữ phiếu chờ

#### Scenario: Thẻ cũ xóa điểm hoặc xóa đề khi dữ liệu đã đổi
- **WHEN** thẻ khác đã thay điểm cùng SBD hoặc nhập thêm bài rồi thẻ cũ bấm xóa điểm hoặc xóa đề
- **THEN** không xóa dữ liệu mới, báo tiếng Việt và tải lại dữ liệu mới nhất; bấm xóa lại lần sau thì xóa được

#### Scenario: Xóa mã đề cuối hoặc gộp cùng đề
- **WHEN** xóa mã đề cuối cùng của đề hoặc khôi phục kiểu gộp cùng đề
- **THEN** danh sách phiếu chờ vẫn được giữ nguyên

#### Scenario: Quét chậm rồi đổi đề
- **WHEN** đang quét ảnh ở đề A và giáo viên đổi sang đề B trước khi quét xong
- **THEN** nút tải ảnh không bị kẹt và kết quả quét đề A không hiện ở đề B

#### Scenario: Thay thế khi màn phiếu đang mở
- **WHEN** khôi phục kiểu thay thế với đáp án mới trong lúc màn phiếu đang mở (bản nháp sạch)
- **THEN** ô đáp án hiển thị giá trị mới và bấm lưu không ghi đè bằng bản cũ

#### Scenario: Soạn dở khi đáp án gốc không đổi
- **WHEN** giáo viên đang sửa dở ô đáp án hoặc soạn mã đề mới chưa lưu rồi khôi phục kiểu gộp mà đáp án gốc không đổi
- **THEN** bản nháp và mã đề mới chưa lưu vẫn được giữ nguyên

#### Scenario: Soạn dở khi đáp án gốc đã đổi
- **WHEN** giáo viên đang sửa dở ô đáp án rồi khôi phục kiểu thay thế làm đổi đáp án gốc
- **THEN** hiện cảnh báo tiếng Việt đã thay đổi ở nơi khác và tải lại đáp án mới nhất

#### Scenario: Thẻ khác đã thêm điểm
- **WHEN** thẻ B đã thêm kết quả vào đề còn thẻ A bấm lưu đáp án cùng đề
- **THEN** kết quả của thẻ B vẫn được giữ nguyên

#### Scenario: Thẻ khác đã đổi đáp án
- **WHEN** thẻ B đã thay đổi đáp án hoặc xóa đề còn thẻ A (dù đã xóa điểm hoặc chấm mã khác) bấm lưu bản cũ
- **THEN** không ghi đè đáp án mới, giữ nguyên hoặc tải lại bản mới nhất kèm cảnh báo nếu có xung đột

#### Scenario: Trùng SBD khi mở nhiều thẻ
- **WHEN** thẻ B đã chấm SBD trùng với phiếu thẻ A sắp xác nhận, hoặc kết quả cũ thay đổi trong lúc hộp hỏi đang mở
- **THEN** không thay thẳng, mở hộp xác nhận thay điểm hoặc hỏi lại với dữ liệu cũ mới nhất
