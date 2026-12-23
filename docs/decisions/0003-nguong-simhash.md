# ADR 0003: Ngưỡng Hamming mặc định cho SimHash

- **Trạng thái:** ĐÃ DUYỆT (Ada, 23/12/2026): ngưỡng mặc định 3. Rigel soạn.
- **Liên quan:** ADR 0002 §2, kế hoạch 1.8, PR #4, PR #19

## Quyết định đề xuất

Giữ mặc định **`maxHamming = 3`**. Kết quả chỉ là **gợi ý**: không bao giờ tự xóa câu, kể cả khi khoảng cách bằng 0.

## Dữ liệu

`fixtures/dedup/**`: 278 cặp tự soạn (153 trùng, 125 không trùng). 215 cặp ban đầu có mọi cặp trùng ở khoảng cách 0, nên recall 1,0 đo trên đó không phân biệt được ngưỡng nào. PR #19 thêm 63 cặp khó.

| Ngưỡng | Precision | Recall | F1 | Bắt đúng | Báo nhầm | Bỏ sót |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0,977 | 0,837 | 0,901 | 128 | 3 | 25 |
| 2 | 0,963 | 0,843 | 0,899 | 129 | 5 | 24 |
| **3** | **0,930** | **0,869** | **0,899** | **133** | **10** | **20** |
| 4 | 0,871 | 0,882 | 0,877 | 135 | 20 | 18 |
| 5 | 0,818 | 0,908 | 0,861 | 139 | 31 | 14 |
| 6 | 0,780 | 0,928 | 0,848 | 142 | 40 | 11 |
| 8 | 0,712 | 0,954 | 0,816 | 146 | 59 | 7 |

Riêng 215 cặp cũ ở ngưỡng 3: precision 0,977, recall 1,0.

Số cặp bị báo ở ngưỡng 3 trong các nhóm khó: `light-edit` (trùng) 6/26; `formula-only` 5/25, `long-stem-change` 2/12, `number-change` 1/35, `shared-words` 2/35 (đều là báo nhầm).

## Lý do

- Từ 3 lên 4 được thêm 2 cặp đúng nhưng thêm 10 báo nhầm. Sau 3, mỗi nấc đều trả giá đắt hơn.
- Giữa 0, 2 và 3, F1 gần như bằng nhau. Chọn 3 vì giáo viên duyệt từng cặp: báo nhầm tốn một lần bấm "Giữ cả hai", còn bỏ sót làm đề có câu lặp.
- Đổi ngưỡng không giải quyết được hai điểm yếu dưới đây.

## Hạn chế đã đo

1. **Chữ ký bỏ mất toán tử.** `·`, `:`, `!`, `'` và dấu trừ đứng trước biến không thành token. `a² · a³` / `a² : a³` và `y = x²` / `y = -x²` ra cùng chữ ký. Đề xuất Lin sửa trong `simhash.ts`, rồi đo lại bảng trên.
2. **Khoảng cách 0 không có nghĩa là hai câu giống hệt.** `cos x` và `sin x` khác token nhưng vẫn ra 0. Giao diện không nên để người dùng hiểu là giống nguyên văn.
3. **Sửa vài chữ thường bị bỏ sót** (20/26 ở ngưỡng 3).
4. Chỉ so phần chữ: công thức OOXML/MathType và hình không được xét.

## Giới hạn của phép đo

Bộ mẫu tự soạn, nhóm khó được chọn để gây khó và tỉ lệ trùng (55%) cao hơn kho đề thật nhiều. Số trên dùng để so các ngưỡng, không phải ước lượng chất lượng trên đề thật. Cần đo lại khi có kho đề thật đã ẩn danh.
