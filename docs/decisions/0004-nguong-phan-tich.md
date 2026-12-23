# ADR 0004: Ngưỡng phân tích câu hỏi và bài làm

- **Trạng thái:** Đã duyệt tạm trên dữ liệu giả lập (Ada duyệt, 23/12/2026) · Rigel soạn · hiệu chỉnh lại khi có ≥ 3 lớp thật ẩn danh
- **Phiên bản mã đã đo:** `VietExam` `main` tại `2cb6c9a` (`packages/core/src/analyze/analyze.ts`, `fixtures/analysis/**`)
- **Liên quan:** ADR 0002 §4, kế hoạch bước 3.1 & 3.4, PR #23, PR #28

## 1. Nguồn dữ liệu và giới hạn trung thực

**Cảnh báo quan trọng:** toàn bộ số đo trong tài liệu này chạy trên **3 bộ dữ liệu giả lập ngẫu nhiên** có sẵn trong `fixtures/analysis/**` (**không phải** dữ liệu lớp thật, không có học sinh thật):

| File | Cỡ mẫu (HS × câu) | Mã đề | Đặc điểm gắn nhãn (`expected`) |
| --- | --- | ---: | --- |
| `class-15-small.json` | 15 × 10 | 2 | `insufficient_n: true`; 1 câu sai đáp án (`q06`) — **phải ra 0 cờ, 0 `NaN`** |
| `class-36-paper.json` | 36 × 12 | 2 | 2 câu sai đáp án (`q04`, `q09`); thi giấy (`time_spent_ms = null`); 26 lượt bỏ trống |
| `class-80-online.json` | 80 × 20 | 2 | 3 câu sai đáp án (`q05`, `q11`, `q17`); 1 câu khó đáp án đúng (`q08`); 1 câu `ZERO_VARIANCE` (`q02`); 3 em làm bừa nửa sau (`HS049`, `HS075`, `HS080`) |

Tất cả câu đều có `k = 4` phương án. Hai bộ đủ mẫu (`class-36-paper`, `class-80-online`) có tổng cộng **32 câu** (5 sai đáp án, 1 khó đúng đáp án, 1 phương sai 0, 25 bình thường) và **116 bài làm** (3 em đoán nhanh, 77 em thường có thời gian, 36 em bài giấy).

Các hạn chế của dữ liệu giả lập:
- Cả 5 câu sai đáp án đều là câu dễ bị ghi sai (tỉ lệ đúng ghi nhận `p ∈ [0,0625; 0,1125]`, phương án thật vượt đáp án ghi `+23` đến `+52` lượt chọn). Chưa có câu **khó nhưng sai đáp án** (ví dụ đáp án thật 35%, đáp án ghi 25%).
- Tỉ lệ thời gian so với trung bình câu tách tuyệt đối: 3 em làm bừa có nửa sau ở `0,020–0,05+` lần trung bình, còn 77 em thường đều nằm trong `[0,489; 1,639]`. Thực tế học sinh có thể chỉ nhanh gấp 3–4 lần trung bình hoặc bấm nhanh rải rác.
- Chưa có dữ liệu cho `k = 2, 3, 5, 6`, chưa có bài online bị thiếu thời gian một phần (`time_spent_ms = null` xen kẽ), chưa có lớp 40–60 HS thật có `r_pb` yếu ở câu bình thường.

Vì vậy, số đo dưới đây dùng để **kiểm chứng hành vi hiện tại và so tương đối giữa các ngưỡng**, **chưa thay thế** việc hiệu chỉnh lại trên dữ liệu lớp thật ẩn danh.

## 2. Ngưỡng mặc định đang có trong mã (`analyze.ts` tại `2cb6c9a`)

| Tham số / quy tắc | Mặc định trong mã | Cấu hình được qua `AnalyzeOptions`? | Ghi chú |
| --- | --- | :---: | --- |
| `minStudents` | `20` (đếm `n` trả lời khác rỗng cho từng câu; đếm `attempts.length` cho `H^T` và `rapid_share`) | Có | Dưới 20 → trả `null` kèm `INSUFFICIENT_N`, 0 cờ |
| Wilson CI | 95% (`Z95 = 1,959964`) | Không | `p`, `p_low`, `p_high` chia cho `attempts.length` (bỏ trống tính là sai) |
| `stable` | `correct >= 8 && attempts.length - correct >= 8` | Không | Chỉ đánh dấu độ ổn định hiển thị, không chặn cờ |
| `LOW_P` (`lowPFactor`) | `p < 1,25 / k` (= `0,3125` khi `k = 4`) | Có (`lowPFactor`) | So trên ước lượng điểm `p`, chưa dùng `p_high` |
| `NEGATIVE_RPB` | `r_pb < 0` (Pearson item-rest) | Không (cố định) | `null` kèm `ZERO_VARIANCE` nếu mọi HS cùng đúng/sai |
| `DISTRACTOR_OVER_KEY` | Có phương án khác đáp án với `count > correct` | Không (cố định) | Không có biên tối thiểu chống nhiễu ngẫu nhiên |
| `htThreshold` (`LOW_HT`) | `0` (Sijtsma `H^T < 0`) | Có | Comment ghi rõ: `0,22` từng gắn cờ 1/3 lớp giả lập 36 HS |
| `minItemsForHt` | `10` | Có | Dưới 10 câu → `h_t = null` (`INSUFFICIENT_N`) |
| `rapidTimeRatio` | `0,1` (dưới 10% thời gian trung bình câu) | Có | Dùng **trung bình** (`mean`), chưa dùng trung vị (`median`) |
| `rapidShare` (`RAPID_ANSWERS`) | `0,3` (`rapid / ids.length >= 0,3`) | Có | Chia cho tổng số câu `ids.length`, không phải số câu có timing |
| Cờ nhiễu kém (`< 5%`) | **Chưa có** | — | Chưa triển khai trong `analyze.ts` |
| Cờ phân biệt kém (`0 ≤ r_pb < 0,2`) | **Chưa có** | — | Chỉ gắn cờ khi `r_pb < 0` |

## 3. Kết quả đo với ngưỡng mặc định

Chạy `analyze(events, answerKey, questions, { variants })` trên cả 3 bộ:

- **`class-15-small.json`:** `hasNaN = false`, 0 cảnh báo, 0 cờ câu hỏi, 0 bài `needs_review`. Mọi chỉ số `p`, `p_low`, `p_high`, `r_pb`, `h_t` đều là `{ value: null, reason_if_null: "INSUFFICIENT_N" }`; `option_counts` vẫn hiển thị đầy đủ (câu `q06` sai đáp án vẫn thấy `B: 11, D: 3`).
- **`class-36-paper.json`:** `hasNaN = false`, 0 cảnh báo, `rapid_share` toàn bộ `null (NO_TIMING)`.
  - Câu bị gắn cờ: `q04` (`p=0,0833`, CI `[0,0287; 0,2183]`, `r_pb=-0,2717`, `stable=false`) và `q09` (`p=0,0833`, CI `[0,0287; 0,2183]`, `r_pb=-0,2717`, `stable=false`) — cả hai đều đủ 3 cờ `[LOW_P, NEGATIVE_RPB, DISTRACTOR_OVER_KEY]`. **Bắt đúng 2/2, báo nhầm 0/10.**
  - Bài `needs_review` (`LOW_HT`): **4/36 (11,1%)** dù không có `rapid_students` (`HS008=-0,5369`, `HS004=-0,2709`, `HS012=-0,1250`, `HS034=-0,0103`).
- **`class-80-online.json`:** `hasNaN = false`, 1 cảnh báo `ZERO_VARIANCE` cho `q02` (`p=1,0000`, `r_pb=null`).
  - Câu bị gắn cờ: `q05` (`p=0,1000`, `r_pb=-0,3166`, `stable=true`), `q11` (`p=0,0625`, `r_pb=-0,2096`, `stable=false`), `q17` (`p=0,1125`, `r_pb=-0,0858`, `stable=true`) đều đủ 3 cờ; `q08` (khó đúng đáp án, `p=0,2250`, CI `[0,1473; 0,3279]`, `r_pb=+0,0890`) bị 2 cờ `[LOW_P, DISTRACTOR_OVER_KEY]`. **Bắt đúng 3/3, báo nhầm 1/17 (`q08`).**
  - Bài `needs_review`: **3/3** em đoán nhanh (`HS049`, `HS075`, `HS080` đều `rapid_share=0,500`, `RAPID_ANSWERS`), **0/77** báo nhầm; `LOW_HT` ra **0/80**.

## 4. Bảng quét ngưỡng: bắt đúng (TP / Recall) và báo nhầm (FP)

### 4.1. Phát hiện câu sai đáp án (32 câu: 5 dương tính, 27 âm tính)

#### a) `lowPFactor` (cờ `LOW_P`, `p < lowPFactor / 4`)

| `lowPFactor` | Ngưỡng `p` (`k=4`) | TP (Recall) | FP | Câu báo nhầm |
| ---: | ---: | :---: | :---: | --- |
| `0,50` | `0,1250` | 5/5 (100%) | 0/27 (0,0%) | — |
| `0,75` | `0,1875` | 5/5 (100%) | 0/27 (0,0%) | — |
| `1,00` | `0,2500` | 5/5 (100%) | 1/27 (3,7%) | `c80:q08` (`p=0,225`) |
| **`1,25` (mã)** | **`0,3125`** | **5/5 (100%)** | **1/27 (3,7%)** | `c80:q08` (`p=0,225`) |
| `1,50` | `0,3750` | 5/5 (100%) | 2/27 (7,4%) | `c36:q10` (`p=0,361`), `c80:q08` |
| `1,75` | `0,4375` | 5/5 (100%) | 5/27 (18,5%) | thêm `c36:q01`, `c80:q01`, `c80:q18` |
| `2,00` | `0,5000` | 5/5 (100%) | 9/27 (33,3%) | thêm `c36:q05`, `c80:q04`, `c80:q09`, `c80:q12` |

Kiểm tra thêm cận trên Wilson 95% (`p_high`): cả 5 câu sai đáp án đều có `p_high ≤ 0,2183` (trong khi `c80:q08` có `p_high = 0,3279 > 0,3125`). Nếu kiểm `p_high < 1,25/k`, báo nhầm trên bộ mẫu này giảm từ `1/27 → 0/27` mà vẫn giữ `5/5`, nhưng cần kiểm chứng trên lớp thật cỡ `20–30` HS vì khoảng CI rộng có thể bỏ sót câu sai đáp án khó.

#### b) Ngưỡng `r_pb` (item-rest; hiện tại mã cố định `< 0`, đo ngoài để so sánh)

| Ngưỡng `r_pb <` | TP (Recall) | FP | Bỏ sót (FN) / Báo nhầm (FP) |
| ---: | :---: | :---: | --- |
| `-0,30` | 1/5 (20%) | 0/27 | FN: `c36:q04`, `c36:q09`, `c80:q11`, `c80:q17` |
| `-0,20` | 4/5 (80%) | 0/27 | FN: `c80:q17` (`r=-0,086`) |
| `-0,10` | 4/5 (80%) | 0/27 | FN: `c80:q17` (`r=-0,086`) |
| **`0,00` (mã)** | **5/5 (100%)** | **0/27 (0,0%)** | — |
| `0,05` | 5/5 (100%) | 1/27 (3,7%) | FP: `c36:q05` (`r=0,043`) |
| `0,10` | 5/5 (100%) | 4/27 (14,8%) | FP: `c36:q01,q05,q11`, `c80:q08` |
| `0,15` | 5/5 (100%) | 5/27 (18,5%) | thêm `c36:q10` (`r=0,117`) |
| `0,20` | 5/5 (100%) | 7/27 (25,9%) | thêm `c36:q02` (`r=0,196`), `c36:q07` (`r=0,178`) |
| `0,30` | 5/5 (100%) | 10/27 (37,0%) | thêm `c80:q04,q09,q16` |

Điểm đáng chú ý: câu phân biệt kém (`0 ≤ r_pb < 0,20`) chiếm tới `7/27` câu bình thường trong hai fixture (`c36` có `6/10` câu thường dưới `0,20`). Vì vậy **không** nên hạ/tăng ngưỡng `NEGATIVE_RPB` lên `0,20` để coi là "sai đáp án"; nếu cần báo câu phân biệt kém thì phải tách mức thông tin riêng (ví dụ `LOW_RPB` mức `info`), chỉ sau khi có dữ liệu thật.

#### c) Biên `DISTRACTOR_OVER_KEY` (`max(nhiễu) - đúng ≥ margin`)

| `margin ≥` | TP (Recall) | FP | Câu báo nhầm |
| ---: | :---: | :---: | --- |
| **`1` (mã)** | **5/5 (100%)** | **1/27 (3,7%)** | `c80:q08` (`+4`: A=22, D=18) |
| `2` | 5/5 (100%) | 1/27 (3,7%) | `c80:q08` (`+4`) |
| `5` | 5/5 (100%) | 0/27 (0,0%) | — |
| `10` | 5/5 (100%) | 0/27 (0,0%) | — |
| `20` | 5/5 (100%) | 0/27 (0,0%) | — |

#### d) So sánh quy tắc kết hợp cờ cho "nghi sai đáp án"

| Quy tắc | TP (Recall) | FP | Câu báo nhầm |
| --- | :---: | :---: | --- |
| Bất kỳ ≥ 1 cờ | 5/5 (100%) | 1/27 (3,7%) | `c80:q08` |
| ≥ 2 cờ bất kỳ | 5/5 (100%) | 1/27 (3,7%) | `c80:q08` (vẫn dính `LOW_P` + `DISTRACTOR_OVER_KEY`) |
| Chỉ `NEGATIVE_RPB` (`r < 0`) | 5/5 (100%) | 0/27 (0,0%) | — |
| `NEGATIVE_RPB && DISTRACTOR_OVER_KEY` | 5/5 (100%) | 0/27 (0,0%) | — |
| `LOW_P && NEGATIVE_RPB` | 5/5 (100%) | 0/27 (0,0%) | — |
| Đủ cả 3 cờ | 5/5 (100%) | 0/27 (0,0%) | — |

### 4.2. Nhiễu kém (`< 5%` hoặc `0` lượt chọn — chưa có trong mã)

Đo phân bố phương án nhiễu trên 2 fixture đủ mẫu:
- `class-36-paper`: 36 phương án nhiễu → `1` phương án `0` lượt (`q06:C`), `3` phương án `< 5%` (`q06:C 0/34`, `q09:C 1/35`, `q12:C 1/34`), nằm trên `3/12` câu.
- `class-80-online`: 60 phương án nhiễu → `3` phương án `0` lượt, đều thuộc câu `ZERO_VARIANCE` `q02` (`A, B, C = 0/80`); không có câu bình thường nào có nhiễu `< 5%`.

Khuyến nghị: MVP chưa cần thêm cờ mới cho nhiễu kém; màn báo cáo chỉ cần làm nổi nhẹ ô `0` lượt chọn khi `n ≥ 20` và câu không phải `ZERO_VARIANCE`.

### 4.3. Kiểu trả lời lệch (`LOW_HT` — Sijtsma `H^T`)

Đo theo **đáp án đã ghi** (đầu vào thật của `analyze`):

| `htThreshold` (`H^T <`) | `c80` bắt em làm bừa (3 em) | `c80` báo nhầm HS thường (77 em) | `c36` báo nhầm (36 em, không có em làm bừa) | Tổng gắn cờ (/116) |
| ---: | :---: | :---: | :---: | :---: |
| `-0,30` | 0/3 | 0/77 (0,0%) | 1/36 (2,8%) | 1 |
| `-0,20` | 0/3 | 0/77 (0,0%) | 2/36 (5,6%) | 2 |
| `-0,10` | 0/3 | 0/77 (0,0%) | 3/36 (8,3%) | 3 |
| **`0,00` (mã)** | **0/3** | **0/77 (0,0%)** | **4/36 (11,1%)** | **4** |
| `0,05` | 0/3 | 2/77 (2,6%) | 4/36 (11,1%) | 6 |
| `0,10` | 0/3 | 6/77 (7,8%) | 7/36 (19,4%) | 13 |
| `0,15` | 0/3 | 7/77 (9,1%) | 7/36 (19,4%) | 14 |
| `0,20` | 1/3 | 8/77 (10,4%) | 12/36 (33,3%) | 21 |
| `0,22` | 2/3 | 9/77 (11,7%) | 12/36 (33,3%) | 23 |
| `0,25` | 2/3 | 12/77 (15,6%) | 14/36 (38,9%) | 28 |
| `0,30` | 3/3 | 16/77 (20,8%) | 20/36 (55,6%) | 39 |

**Phát hiện quan trọng khi thử chấm bằng đáp án thật** (tức sau khi giáo viên sửa các câu sai đáp án):

| Bộ dữ liệu | `H^T` trung vị (ghi → thật, chỉ tính giá trị khác `null`) | `H^T < 0` (ghi → thật) | `H^T < 0,22` (ghi → thật) |
| --- | :---: | :---: | :---: |
| `class-36-paper` (12 câu, `p` thật ∈ `[0,36; 0,75]`) | `0,2909 → 0,0896` (`n=36→35`) | `4/36 (11,1%) → 10/36 (27,8%)` | `12/36 (33,3%) → 27/36 (75,0%)` |
| `class-80-online` (20 câu, `p` thật ∈ `[0,23; 1,00]`) | `0,3811 → 0,2412` (`n=80→78`) | `0/80 (0,0%) → 2/80 (2,5%)` | `11/80 (13,8%) → 33/80 (41,3%)` |

Lý do: các câu sai đáp án bị đảo cực làm dải độ khó bị kéo rộng giả (`0,06..1,00`), vô tình đẩy `H^T` lên cao. Khi sửa đúng đáp án, đề 12 câu có độ khó nằm gọn trong `[0,36; 0,75]` khiến `H^T` trung vị tụt xuống `0,0896` — ngay cả ở ngưỡng `0`, hơn một phần tư lớp thường bị báo nhầm; còn `0,22` báo nhầm tới 75% lớp. Điều này khẳng định **tuyệt đối không tăng `htThreshold` lên 0,22**, và trên đề ngắn (`< 15–20` câu) nên thận trọng với cờ `LOW_HT`.

### 4.4. Đoán nhanh (`RAPID_ANSWERS`: `rapidTimeRatio × rapidShare`)

Trên `class-80-online` (3 em làm bừa nửa sau, 77 em thường): mọi tổ hợp trong `rapidTimeRatio ∈ {0,05; 0,10; 0,15; 0,20; 0,25; 0,30; 0,40}` × `rapidShare ∈ {0,10; 0,20; 0,25; 0,30; 0,40; 0,50}` đều đạt **TP = 3/3, FP = 0/77**.

Chênh lệch giữa `mean` và `median` thời gian từng câu trên `class-80-online` lớn nhất là `8,5%` (`q05`: mean `40.913 ms`, median `37.696 ms`). Kết quả tách tuyệt đối này là do bộ sinh ngẫu nhiên (`HS049/HS075/HS080` có `p50` tỉ lệ thời gian chỉ `0,044–0,049` và đúng `10/20` câu `< 0,1×mean`; em thường nhỏ nhất là `0,489×mean`).

### 4.5. Ngưỡng cỡ mẫu tối thiểu (`minStudents` và `minItemsForHt`)

| `minStudents` | `class-15-small` (15 HS) | `class-36-paper` (36 HS) | `class-80-online` (80 HS) |
| ---: | --- | --- | --- |
| `10` hoặc `15` | 2 câu cờ (`q06` đúng, **`q05` báo nhầm `r=-0,039`**), **3/15 HS `LOW_HT` báo nhầm** | 2 câu cờ, 4 HS | 4 câu cờ, 3 HS |
| `16`–`30` (`20` mã) | **0 câu cờ, 0 HS, `htNull=15/15`** | 2 câu cờ, 4 HS | 4 câu cờ, 3 HS |
| `35` | 0 câu cờ, 0 HS | 1 câu cờ (mất `q04` vì `n=34`) | 4 câu cờ, 3 HS |
| `40` | 0 câu cờ, 0 HS | 0 câu cờ, `htNull=36/36` | 4 câu cờ, 3 HS |

Đáng chú ý: khi hạ `minStudents` xuống `15`, `class-15-small` lập tức phát sinh **1 câu báo nhầm** (`q05`, `p=0,80`, `r_pb=-0,039`) và **3/15 (20%) bài báo nhầm `LOW_HT`** (`HS006=-0,129`, `HS007=-0,278`, `HS008=-0,146`). Giữ `minStudents = 20` là hợp lý.

Quét `minItemsForHt`:
- `5, 10, 12`: `c36` (12 câu) vẫn tính `H^T` và ra `4/36` `LOW_HT`; `c80` (20 câu) ra `0/80`.
- `13, 15, 20`: `c36` chuyển thành `INSUFFICIENT_N` (`36/36`), loại bỏ toàn bộ báo nhầm `LOW_HT` trên đề ngắn; `c80` vẫn tính bình thường.

## 5. Khuyến nghị ngưỡng mặc định (chờ Ada duyệt)

| Tham số | Mã hiện tại | Đề xuất | Cần sửa `analyze.ts`? | Lý do |
| --- | :---: | :---: | :---: | --- |
| `minStudents` | `20` | **`20`** | Không | Chặn nhiễu ở lớp 15 HS; vẫn đủ cho lớp 36 và 80 HS |
| `lowPFactor` | `1,25` (`p < 1,25/k`) | **`1,25`** (hiển thị kèm Wilson CI; trên UI xem `LOW_P` một mình chỉ là cảnh báo nhẹ) | Không (tùy chọn cân nhắc `p_high` ở đợt hiệu chỉnh thật) | Bắt 5/5 câu sai đáp án; chỉ dính `c80:q08` (câu khó thật) mà giáo viên cần biết câu đang ở mức đoán mò |
| `NEGATIVE_RPB` | `r_pb < 0` | **`r_pb < 0`** | Không | Bắt 5/5 câu sai đáp án, 0/27 báo nhầm; không tăng lên `0,1` hay `0,2` vì sẽ kéo 4–7 câu thường vào |
| `DISTRACTOR_OVER_KEY` | `max_d > correct` | **`max_d > correct`** (nhưng ưu tiên cao khi đi kèm `NEGATIVE_RPB`) | Không | Đơn giản, dễ giải thích cho giáo viên; trên bộ mẫu chỉ dính `q08` (`+4`) |
| `htThreshold` | `0` | **`0` (giữ tạm)** — **cân nhắc hạ xuống `-0,10`** nếu sau khi có lớp thật tỉ lệ `LOW_HT` vẫn > 5% | Không đổi ngay | `0,22` báo nhầm 33–75% lớp; `0` vẫn báo nhầm 11–28% ở đề 12 câu |
| `minItemsForHt` | `10` | **`15`** *(khác mã hiện tại)* | **Ada giao Lin nếu duyệt** | Đề 12 câu (`class-36-paper`) quá ngắn, độ phương sai `H^T` rất cao (`4/36` báo nhầm theo đáp án ghi, `10/36` theo đáp án thật); nâng lên `15` tắt `LOW_HT` cho bài kiểm tra ngắn, giữ bật cho bài ≥ 15 câu |
| `rapidTimeRatio` | `0,1` | **`0,1`** (đề xuất thêm: dùng `median` thay `mean` khi có lớp thật) | Chưa bắt buộc | An toàn với mọi biến động trong fixture; giữ câu chữ "trả lời rất nhanh", tuyệt đối không dùng "gian lận" |
| `rapidShare` | `0,3` | **`0,3`** | Không | Yêu cầu ít nhất 30% số câu quá nhanh mới nhắc xem lại |

Ghi chú giao diện cho Pixel (bước 3.3, không cần đổi mã `analyze`):
- Câu có đủ `NEGATIVE_RPB` **và** `DISTRACTOR_OVER_KEY` (hoặc cả 3 cờ) nên đặt lên đầu nhóm "Nghi sai đáp án" — trên bộ mẫu hiện tại nhóm này đạt **5/5 bắt đúng, 0/27 báo nhầm**.
- Câu chỉ có `LOW_P` / `DISTRACTOR_OVER_KEY` với `r_pb ≥ 0` (như `q08`) nên ghi rõ "Câu khó, vẫn phân biệt được — kiểm tra xem có phải nội dung khó hay nhiễu gây nhầm".
- Không dùng từ "gian lận" trong mọi thông báo `LOW_HT` hay `RAPID_ANSWERS`.

## 6. Ghi nhận kỹ thuật trong `analyze.ts` (chưa tự sửa `packages/core/src/**`)

1. `rapid_share` chia cho `ids.length` thay vì `timed` (dòng 260). Với bài online làm đủ không khác, nhưng nếu học sinh bỏ trống nhiều câu có `time_spent_ms = null`, tỉ lệ trả lời quá nhanh sẽ bị pha loãng.
2. `meanMs` (dòng 249–252) dùng trung bình cộng, dễ bị kéo lệch khi có vài học sinh treo máy rất lâu hoặc nhiều em bấm nhanh cùng lúc; `median` bền hơn với dữ liệu lớp thật.
3. `minStudents` (dòng 206) so với `n` (không bỏ trống), trong khi `p`, Wilson CI và `stable` (dòng 209–216) chia cho `attempts.length` (coi bỏ trống là sai). Ví dụ `class-36-paper:q11` có `n=30, blank=6, ok=20`: `p = 20/36 = 0,5556` (so với `20/30 = 0,6667`). Hành vi này có chủ đích (ghi ở đầu `analyze.ts`), nhưng màn báo cáo nên chú thích rõ để giáo viên không hiểu nhầm.
4. `personFit` tính `H^T` trên toàn bộ câu, gồm cả câu `ZERO_VARIANCE` và câu nghi sai đáp án (chưa cảnh báo độ tin cậy `LOW_HT` giảm mạnh trên đề có `r_pb < 0`).
5. `NEGATIVE_RPB` (`r < 0`) và `DISTRACTOR_OVER_KEY` (`count > correct`) đang ghi cứng, chưa mở tham số qua `AnalyzeOptions` nếu sau này cần hiệu chỉnh trên dữ liệu thật.
6. Khi đã có `fixtures/analysis` mới, nên bổ sung các ca còn thiếu: câu **khó nhưng sai đáp án**, câu **có nhiễu kém rõ rệt**, học sinh **đoán nhanh rải rác ở mức 0,15–0,25×mean**, và bài online **mất `time_spent_ms` một phần**.

## 7. Tiêu chí hiệu chỉnh lại khi có dữ liệu lớp thật (ẩn danh)

ADR này **phải được đo và duyệt lại** trước khi coi ngưỡng là chốt lâu dài khi có tối thiểu:
- ≥ 3 lớp thật ẩn danh (mỗi lớp ≥ 30 HS, có ít nhất 1 đề online có `time_spent_ms` và 1 đề ≥ 30 câu),
- Có nhãn xác nhận từ giáo viên cho: câu sai đáp án thật (kể cả câu khó), câu kém chất lượng, và bài cần xem lại.
- Mục tiêu hiệu chỉnh: Recall câu sai đáp án ≥ 90% với báo nhầm ≤ 10%; tỉ lệ `LOW_HT` trên lớp bình thường ≤ 5% (nếu vẫn cao hơn thì hạ `htThreshold` xuống `-0,10` hoặc tắt mặc định cờ `LOW_HT` cho bài < 20 câu).

## 8. Lệnh tái lập số đo

Chạy từ thư mục gốc repo `VietExam` (`main` tại `2cb6c9a`, Node ≥ 24, không ghi thêm file vào repo):

1. Chạy kiểm thử mặc định trên cả 3 fixture:

```bash
npx vitest run packages/core/test/analyze-fixtures.test.ts tests/analysis-fixtures.test.ts
```

2. Quét lại các bảng ngưỡng chính (`lowPFactor`, `r_pb`, `DISTRACTOR_OVER_KEY`, `htThreshold`, `minStudents`, `minItemsForHt`, `rapidTimeRatio × rapidShare`) và đối chiếu `H^T` giữa đáp án ghi và đáp án thật bằng chính `analyze.ts` qua Vite SSR loader:

```bash
node --input-type=module <<'EOF'
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";

const server = await createServer({ logLevel: "error", server: { middlewareMode: true }, appType: "custom" });
try {
  const { analyze } = await server.ssrLoadModule("/packages/core/src/analyze/analyze.ts");
  const dir = path.resolve("fixtures/analysis");
  const fxs = ["class-15-small.json", "class-36-paper.json", "class-80-online.json"]
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const evalFx = fxs.filter((f) => !f.expected.insufficient_n);
  const raw = Object.fromEntries(fxs.map((fx) => [fx.name, analyze(fx.events, fx.answerKey, fx.questions, { variants: fx.variants })]));

  const r15 = raw["class-15-small"];
  console.log("class-15 default:", {
    flags: r15.items.flatMap((i) => i.flags).length,
    reviews: r15.attempts.filter((a) => a.needs_review).length,
    hasNaN: /NaN|Infinity/.test(JSON.stringify(r15)),
  });

  for (const lowPFactor of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
    let tp = 0, fp = 0;
    for (const fx of evalFx) {
      const r = analyze(fx.events, fx.answerKey, fx.questions, { variants: fx.variants, lowPFactor });
      for (const it of r.items) {
        const pos = Object.hasOwn(fx.expected.wrong_key, it.question_id);
        const pred = it.flags.some((x) => x.code === "LOW_P");
        if (pos && pred) tp++;
        else if (!pos && pred) fp++;
      }
    }
    console.log(`lowPFactor=${lowPFactor}: TP=${tp}/5 FP=${fp}/27`);
  }

  for (const cut of [-0.3, -0.2, -0.1, 0, 0.05, 0.1, 0.15, 0.2, 0.3]) {
    let tp = 0, fp = 0;
    for (const fx of evalFx) {
      for (const it of raw[fx.name].items) {
        const pos = Object.hasOwn(fx.expected.wrong_key, it.question_id);
        const pred = it.r_pb.value !== null && it.r_pb.value < cut;
        if (pos && pred) tp++;
        else if (!pos && pred) fp++;
      }
    }
    console.log(`r_pb<${cut}: TP=${tp}/5 FP=${fp}/27`);
  }

  for (const margin of [1, 2, 5, 10, 20]) {
    let tp = 0, fp = 0;
    for (const fx of evalFx) {
      for (const it of raw[fx.name].items) {
        const pos = Object.hasOwn(fx.expected.wrong_key, it.question_id);
        const key = fx.questions.find((q) => q.id === it.question_id).correct[0];
        const maxD = Math.max(...Object.entries(it.option_counts).filter(([k]) => k !== key).map(([, v]) => v));
        const pred = maxD - it.correct_count >= margin;
        if (pos && pred) tp++;
        else if (!pos && pred) fp++;
      }
    }
    console.log(`distractor_margin>=${margin}: TP=${tp}/5 FP=${fp}/27`);
  }

  for (const htThreshold of [-0.3, -0.2, -0.1, 0, 0.05, 0.1, 0.15, 0.2, 0.22, 0.25, 0.3]) {
    const counts = evalFx.map((fx) => {
      const r = analyze(fx.events, fx.answerKey, fx.questions, { variants: fx.variants, htThreshold });
      const rapid = r.attempts.filter((a) => fx.expected.rapid_students.includes(a.student_code) && a.reasons.some((x) => x.code === "LOW_HT")).length;
      const nonRapid = r.attempts.filter((a) => !fx.expected.rapid_students.includes(a.student_code) && a.reasons.some((x) => x.code === "LOW_HT")).length;
      return `${fx.name}:${rapid}/${nonRapid}`;
    });
    console.log(`ht<${htThreshold}: ${counts.join(" | ")}`);
  }

  const LABELS = "ABCDEF";
  for (const fx of evalFx) {
    const trueMap = new Map(fx.questions.map((q) => [q.id, fx.expected.wrong_key[q.id] ?? q.correct[0]]));
    const trueQ = fx.questions.map((q) => ({ ...q, correct: [trueMap.get(q.id)] }));
    const trueKey = {
      exam_id: fx.answerKey.exam_id,
      variants: Object.fromEntries(
        fx.variants.map((v) => [
          v.variant_code,
          [...v.items].sort((a, b) => a.position - b.position).map((it) => LABELS[it.option_order.indexOf(trueMap.get(it.question_id))]),
        ]),
      ),
    };
    const rTrue = analyze(fx.events, trueKey, trueQ, { variants: fx.variants });
    const hts = (r) => r.attempts.map((a) => a.h_t.value).filter((v) => v !== null).sort((a, b) => a - b);
    const recH = hts(raw[fx.name]), truH = hts(rTrue);
    console.log(
      `true_key_ht ${fx.name}: med ${recH[Math.floor(recH.length / 2)].toFixed(4)}->${truH[Math.floor(truH.length / 2)].toFixed(4)}, ` +
        `<0: ${recH.filter((v) => v < 0).length}->${truH.filter((v) => v < 0).length}, ` +
        `<0.22: ${recH.filter((v) => v < 0.22).length}->${truH.filter((v) => v < 0.22).length}`,
    );
  }

  const fx80 = fxs.find((f) => f.name === "class-80-online");
  for (const rapidTimeRatio of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4]) {
    const cells = [0.1, 0.2, 0.25, 0.3, 0.4, 0.5].map((rapidShare) => {
      const r = analyze(fx80.events, fx80.answerKey, fx80.questions, { variants: fx80.variants, rapidTimeRatio, rapidShare });
      const tp = r.attempts.filter((a) => fx80.expected.rapid_students.includes(a.student_code) && a.reasons.some((x) => x.code === "RAPID_ANSWERS")).length;
      const fp = r.attempts.filter((a) => !fx80.expected.rapid_students.includes(a.student_code) && a.reasons.some((x) => x.code === "RAPID_ANSWERS")).length;
      return `${rapidShare}:${tp}/${fp}`;
    });
    console.log(`rapid ratio=${rapidTimeRatio}: ${cells.join(" | ")}`);
  }

  for (const minStudents of [15, 16, 20, 35, 40]) {
    const counts = fxs.map((fx) => {
      const r = analyze(fx.events, fx.answerKey, fx.questions, { variants: fx.variants, minStudents });
      return `${fx.name}:items=${r.items.filter((i) => i.flags.length).length},rev=${r.attempts.filter((a) => a.needs_review).length}`;
    });
    console.log(`minStudents=${minStudents}: ${counts.join(" | ")}`);
  }

  for (const minItemsForHt of [10, 12, 13, 15, 20]) {
    const counts = evalFx.map((fx) => {
      const r = analyze(fx.events, fx.answerKey, fx.questions, { variants: fx.variants, minItemsForHt });
      return `${fx.name}:null=${r.attempts.filter((a) => a.h_t.reason_if_null === "INSUFFICIENT_N").length},lowHt=${r.attempts.filter((a) => a.reasons.some((x) => x.code === "LOW_HT")).length}`;
    });
    console.log(`minItemsForHt=${minItemsForHt}: ${counts.join(" | ")}`);
  }
} finally {
  await server.close();
}
EOF
```
