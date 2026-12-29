// Dữ liệu mẫu công khai lấy nguyên từ openspec/changes/them-spec-nen/specs/.
// Không chứa dữ liệu thật hay thông tin bí mật.

export const SAMPLE_CSV = [
  "question,A,B,C,D,answer,topic",
  '"Thủ đô của Việt Nam là thành phố nào?",Huế,Hà Nội,Đà Nẵng,Cần Thơ,B,Địa',
  "2 + 2 = ?,3,4,5,6,B,Toán",
  "Màu của lá cây là gì?,Đỏ,Xanh,Vàng,Tím,B,Sinh",
].join("\n");

export const SAMPLE_Q1_ID = "e005fbb402fa33db-1";
export const SAMPLE_Q2_ID = "20092d7c072988a1-1";
export const SAMPLE_Q3_ID = "6e3ed928754657cd-1";
export const SAMPLE_EXAM_ID = "f38707d7643baf3f";

// Khoá thử nghiệm công khai (không phải secret), byte 0x00..0x1f dạng base64url.
export const PUBLIC_TEST_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
