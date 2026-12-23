# Bộ cặp câu có nhãn cho phát hiện trùng (kế hoạch 1.8)

278 cặp câu trắc nghiệm tiếng Việt, **tự soạn**, không chép từ đề có bản quyền. Dùng để đo precision/recall của SimHash (bước 1.2) và chọn ngưỡng Hamming (ADR 0003). Bộ này chưa đo gì.

## Định dạng

Mỗi nhóm một file `<category>.json`:

```json
{
  "category": "exact",
  "pairs": [
    {
      "id": "exact-001",
      "label": "duplicate",
      "note": "kiểu biến đổi (tùy chọn)",
      "a": { "stem": "…", "options": ["…", "…", "…", "…"], "correct": "B" },
      "b": { "stem": "…", "options": ["…", "…", "…", "…"], "correct": "B" }
    }
  ]
}
```

`correct` là `"A"`–`"D"` theo thứ tự `options` của chính câu đó.

## Nhãn

- `duplicate`: cùng một câu hỏi; giáo viên chỉ nên giữ một bản. Công cụ **nên** báo cặp này.
- `not_duplicate`: hai câu hỏi khác nhau (đáp án, dữ kiện hoặc điều được hỏi khác), dù chữ gần giống. Công cụ **không nên** báo.

## Số lượng

| category | nội dung | duplicate | not_duplicate | tổng |
| --- | --- | ---: | ---: | ---: |
| `exact` | trùng nguyên văn | 25 | 0 | 25 |
| `punct-whitespace` | khác dấu câu hoặc khoảng trắng (gồm tab, xuống dòng, U+00A0) | 30 | 0 | 30 |
| `option-order` | cùng phương án, khác thứ tự | 30 | 0 | 30 |
| `unicode-nfc-nfd` | `a` là NFC, `b` là NFD hoặc trộn | 25 | 0 | 25 |
| `number-change` | đổi số liệu trong phần dẫn | 0 | 35 | 35 |
| `short` | phần dẫn dưới 8 từ (tách theo khoảng trắng) | 17 | 18 | 35 |
| `shared-words` | câu khác nhau nhưng chung nhiều từ | 0 | 35 | 35 |
| `formula-only` | cùng phương án, phần dẫn chỉ khác phép toán, dấu hoặc biểu thức | 0 | 25 | 25 |
| `long-stem-change` | phần dẫn dài, chỉ đổi một số hoặc một từ | 0 | 12 | 12 |
| `light-edit` | cùng câu, gõ lại lệch vài chữ | 26 | 0 | 26 |
| **Tổng** | | **153** | **125** | **278** |

## Lưu ý khi đo

- `number-change` gắn nhãn `not_duplicate` vì đáp án hoặc dữ kiện khác. Đây là quyết định về nhãn: nếu muốn giáo viên vẫn được nhắc về câu "cùng khuôn, khác số", phải đổi nhãn trước khi chỉnh ngưỡng. Vài cặp có cùng đáp án (ví dụ hai hình chữ nhật cùng chu vi) nhưng vẫn là hai câu khác nhau.
- Tỉ lệ trùng trong bộ này (khoảng 55%) cao hơn nhiều so với kho đề thật, nên precision đo được sẽ lạc quan. Nên báo kèm kết quả theo từng nhóm.
- Ba nhóm `formula-only`, `long-stem-change`, `light-edit` cố ý khó: bảy nhóm đầu không có cặp trùng nào khác khoảng cách 0 nên recall đo trên chúng luôn là 1,0.
- Đây là câu tự soạn, ngắn và không có công thức OOXML hay hình; chưa đại diện cho đề `.docx` thật.
- Dấu tổ hợp và U+00A0 được ghi dạng `\uXXXX` để trình soạn thảo không tự chuẩn hóa. Đừng đổi thành ký tự thường.
