# Bộ kết quả lớp giả lập cho `analyze` (kế hoạch 3.1, 3.4)

**Dữ liệu sinh ngẫu nhiên, không có học sinh thật.** Không thay cho bộ lớp thật ẩn danh mà bước 3.4 yêu cầu.

| file | học sinh × câu | dùng để kiểm |
| --- | --- | --- |
| `class-80-online.json` | 80 × 20, 2 mã đề | 3 câu sai đáp án, 1 câu khó đáp án đúng (nhiễu), 1 câu `ZERO_VARIANCE`, 3 em làm bừa |
| `class-36-paper.json` | 36 × 12, 2 mã đề | 2 câu sai đáp án, `time_spent_ms = null`, có bỏ trống |
| `class-15-small.json` | 15 × 10, 2 mã đề | `INSUFFICIENT_N`: không gắn cờ nào |

Mỗi file gồm `questions`, `variants`, `answerKey`, `events` theo `schema.ts`, và `expected` (đáp án thật của câu sai, câu khó, câu phương sai 0, học sinh làm bừa).

- `questions[].correct` và `answerKey` là đáp án **đã ghi** (sai ở các câu trong `expected.wrong_key`). `analyze` không được đọc `expected`.
- `events[].selected` là id phương án gốc; `answerKey` là nhãn in theo mã đề.
- `hard_but_correct_key` có thể bị cờ `p < 1,25/k`; đó là một báo nhầm cần đếm ở ADR 0004.
- Chưa tính H^T, khoảng Wilson hay ngưỡng cờ: đó là phần của `analyze`.
