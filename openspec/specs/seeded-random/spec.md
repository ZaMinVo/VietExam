# seeded-random Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của bộ số giả ngẫu nhiên theo seed.

## Requirements

### Requirement: Sinh trạng thái từ chuỗi seed
`createRng(seed)` SHALL sinh trạng thái 128 bit từ `seed.normalize("NFC")` bằng cyrb128 trên từng đơn vị mã UTF-16.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `packages/core/src/rng.ts`, `createRng(seed: string)` trả đối tượng có `nextUint32()` và `nextInt(max)`.

Mọi phép nhân là `Math.imul` (32 bit), `>>>` là dịch phải không dấu. Khởi tạo `h1=1779033703, h2=3144134277, h3=1013904242, h4=2773480762`.
Với mỗi đơn vị mã `k`, lần lượt:
- `h1 = h2 ^ imul(h1 ^ k, 597399067)`
- `h2 = h3 ^ imul(h2 ^ k, 2869860233)`
- `h3 = h4 ^ imul(h3 ^ k, 951274213)`
- `h4 = h1 ^ imul(h4 ^ k, 2716044179)`

Kết thúc, lần lượt:
- `h1 = imul(h3 ^ (h1 >>> 18), 597399067)`
- `h2 = imul(h4 ^ (h2 >>> 22), 2869860233)`
- `h3 = imul(h1 ^ (h3 >>> 17), 951274213)`
- `h4 = imul(h2 ^ (h4 >>> 19), 2716044179)`
- `h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1`

Trạng thái `(s0,s1,s2,s3) = (h1,h2,h3,h4)`. Trạng thái toàn số 0 SHALL bị từ chối bằng `RangeError`. **Nhánh này không kiểm được**: `createRng` chỉ nhận chuỗi, không có API công khai để đặt trạng thái và chưa biết seed nào cho ra toàn 0; không cần viết test.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Seed ASCII
- **WHEN** gọi `nextUint32()` bốn lần trên `createRng("vietexam")`
- **THEN** kết quả lần lượt là 719502650, 1361917028, 3659979342, 2481885704

#### Scenario: Seed tiếng Việt, hai dạng Unicode
- **WHEN** seed là "Đề số 1" ở dạng NFC hoặc NFD
- **THEN** hai số đầu đều là 3365324769, 1906244198

#### Scenario: Seed rỗng vẫn hợp lệ
- **WHEN** gọi `createRng("")` hai lần
- **THEN** hai bộ sinh cho cùng một dãy, không ném lỗi

### Requirement: Dãy số xoshiro128**
Bộ sinh SHALL theo xoshiro128** 1.1 với số học 32 bit không dấu.

Mỗi lần: `result = rotl(s1*5, 7) * 9`; `t = s1 << 9`; `s2^=s0; s3^=s1; s1^=s2; s0^=s3; s2^=t; s3=rotl(s3,11)`.

#### Scenario: Cùng seed cùng dãy
- **WHEN** tạo hai bộ sinh cùng seed
- **THEN** mọi giá trị ở cùng vị trí bằng nhau

#### Scenario: Khác seed khác dãy
- **WHEN** seed là "a" và "b"
- **THEN** hai dãy bốn số đầu khác nhau

#### Scenario: Phạm vi giá trị
- **WHEN** gọi `nextUint32()` nhiều lần
- **THEN** mọi kết quả là số nguyên trong `0..2^32-1`

### Requirement: Số nguyên trong khoảng không lệch
`nextInt(max)` SHALL trả số nguyên trong `0..max-1` bằng lấy mẫu loại bỏ.

Ngưỡng `limit = 2^32 - (2^32 mod max)`; lấy `nextUint32()` đến khi nhỏ hơn `limit`, trả `x mod max`. `max` MUST là số nguyên trong `1..2^32`, ngược lại `RangeError`.

#### Scenario: Xúc xắc
- **WHEN** gọi `nextInt(6)` sáu lần trên `createRng("vietexam")`
- **THEN** được 2, 2, 0, 2, 1, 2

#### Scenario: max bằng 1
- **WHEN** gọi `nextInt(1)`
- **THEN** được 0

#### Scenario: max sai
- **WHEN** `max` là 0, -1, 1.5 hoặc `2^32+1`
- **THEN** ném `RangeError`
