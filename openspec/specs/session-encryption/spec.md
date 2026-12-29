# session-encryption Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của khoá phiên, bản mã, liên kết tham gia.

## Requirements

### Requirement: Định dạng khoá phiên
Khoá phiên SHALL là 32 byte ngẫu nhiên viết base64url không đệm (43 ký tự, `^[A-Za-z0-9_-]{43}$`).

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `packages/core/src/crypto.ts`: `generateKey()`, `importKey(key)`, `encryptBody(key,value,context)`, `decryptBody(key,body,context)`, `joinUrl(base,key)`, `keyFromJoinUrl(url)`. Dùng Web Crypto.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Sinh khoá
- **WHEN** gọi `generateKey()` hai lần
- **THEN** hai chuỗi khớp mẫu và khác nhau

#### Scenario: Khoá sai dạng
- **WHEN** `importKey` nhận chuỗi 42 ký tự, có `+`, `/` hoặc `=`
- **THEN** lỗi `RangeError` "Khóa phiên không hợp lệ."

#### Scenario: Ngữ cảnh không bảo mật
- **GIVEN** môi trường không có `crypto.subtle`
- **WHEN** gọi hàm cần mã hoá
- **THEN** lỗi "Trình duyệt chỉ cho mã hóa trên HTTPS hoặc localhost."

### Requirement: Định dạng bản mã
`encryptBody` SHALL trả base64 chuẩn (có đệm) của `IV || ciphertext || tag` bằng AES-256-GCM.

IV 12 byte ngẫu nhiên, tag 16 byte. Bản rõ là `JSON.stringify(value)` mã UTF-8.

#### Scenario: Vector giải mã cố định
- **GIVEN** khoá thử nghiệm công khai (không phải secret) `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`, context `{field:"attempt",sessionId:"S",attemptId:"A",seq:3}`
- **WHEN** giải mã `DLd9+DJRt76rgWa0u6PgavmredOlZqisH4Tp6H1vRZwE3C9dLaMAbeBihiJh`
- **THEN** được `{"chào":"bạn"}`

#### Scenario: Mỗi lần mã một IV mới
- **WHEN** mã cùng giá trị hai lần
- **THEN** hai bản mã khác nhau và đều giải ra giá trị gốc

#### Scenario: Độ dài
- **WHEN** bản rõ UTF-8 dài `n` byte
- **THEN** base64 giải ra đúng `n+28` byte

### Requirement: Ràng buộc ngữ cảnh (AAD)
Bản mã SHALL được gắn với AAD UTF-8 `vietexam/v1|{sessionId}|{field}|{attempt}`.

| field | sessionId | attempt | Ví dụ |
|---|---|---|---|
| `exam` | rỗng | rỗng | `vietexam/v1\|\|exam\|` |
| `reveal` | id phiên | rỗng | `vietexam/v1\|S\|reveal\|` |
| `attempt` | id phiên | `{attemptId}\|{seq}` | `vietexam/v1\|S\|attempt\|A\|3` |

Id rỗng hoặc chứa `|`, hay `seq` không phải số nguyên an toàn không âm, MUST bị từ chối bằng `RangeError`.

#### Scenario: Đúng ngữ cảnh
- **WHEN** giải mã với đúng context đã dùng để mã
- **THEN** được giá trị gốc

#### Scenario: seq bằng 0
- **WHEN** `seq` là 0
- **THEN** mã và giải mã được

#### Scenario: Id không hợp lệ
- **WHEN** `attemptId` chứa `|`
- **THEN** ném `RangeError`

### Requirement: Một lỗi giải mã duy nhất
Mọi thất bại giải mã SHALL ném `DecryptError` "Không giải mã được dữ liệu: sai khóa hoặc dữ liệu đã bị thay đổi."

#### Scenario: Sai khoá
- **WHEN** giải bằng khoá khác
- **THEN** ném `DecryptError`

#### Scenario: Đổi ngữ cảnh
- **WHEN** đổi `seq`, `field`, `sessionId` hoặc `attemptId`
- **THEN** ném `DecryptError`

#### Scenario: Bản mã hỏng
- **WHEN** đổi một byte hoặc đưa chuỗi không phải base64
- **THEN** ném `DecryptError`

### Requirement: Khoá trong fragment đường dẫn
`joinUrl(base,key)` SHALL trả `{base}#k={key}` để khoá nằm trong fragment, không gửi lên máy chủ.

`keyFromJoinUrl` khớp `#k=([A-Za-z0-9_-]{43})$`, không khớp trả `null`.

#### Scenario: Đi và về
- **WHEN** `keyFromJoinUrl(joinUrl(base,key))`
- **THEN** được `key`

#### Scenario: Không có khoá hoặc thừa ký tự
- **WHEN** URL không có `#k=` hoặc còn ký tự sau 43 ký tự khoá
- **THEN** trả `null`

#### Scenario: Đầu vào sai
- **WHEN** `base` đã có `#` hoặc khoá sai dạng
- **THEN** `joinUrl` ném `RangeError`
