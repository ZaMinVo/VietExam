// Lớp adapter nối trực tiếp @vietexam/core cho tất cả các hàm M1
// (importCsv, importDocx, mixExam, exportExam, escapeCsvCell, findDuplicates, buildIndex, search).

import { MAX_CSV_BYTES } from "@vietexam/core/import/csv";
import { MAX_DOCX_BYTES } from "@vietexam/core/import/docx";

export { MAX_CSV_BYTES, MAX_DOCX_BYTES };
export { importCsv, type ImportResult } from "@vietexam/core/import/csv";
export { importDocx, type DocxImportResult } from "@vietexam/core/import/docx";
export { importDocxInWorker } from "./docxClient";
export { escapeCsvCell } from "@vietexam/core/export/csv";
export { exportAnswerKey } from "@vietexam/core/export/docx";
export { exportExam } from "@vietexam/core/export/exam";
export { mixExam, type MixResult } from "@vietexam/core/mix";
export { findDuplicates, isLowConfidence, simhash } from "@vietexam/core/dedup";
export { buildIndex, search, type SearchIndex } from "@vietexam/core/search";
export { drawByBlueprint, type BlueprintResult, type Shortfall } from "@vietexam/core/blueprint";

/** Reads at most one byte past the limit, so an oversized file is rejected without loading it all. */
export async function readImportBytes(file: Blob, isDocx: boolean): Promise<Uint8Array> {
  const limit = isDocx ? MAX_DOCX_BYTES : MAX_CSV_BYTES;
  return new Uint8Array(await file.slice(0, limit + 1).arrayBuffer());
}

export const SAMPLE_CSV_NAME = "de-mau-vat-ly-12.csv";

// Đúng chuẩn cột bắt buộc của @vietexam/core/import/csv (question, A, B, answer; các cột khác tùy chọn).
// Gồm 10 câu hợp lệ (có 1 cặp gần trùng ở dòng 12–13 khác dấu câu) và các dòng lỗi để kiểm tra cảnh báo.
export const SAMPLE_CSV_TEXT = [
  "type,topic,question,A,B,C,D,answer,keep_order,tags,ghi_chu",
  'single,Dao động cơ,"Một con lắc lò xo dao động điều hòa với tần số góc ω. Chu kỳ dao động T là?","T = 2π/ω","T = ω/(2π)","T = 2πω","T = 1/ω",A,false,"co-ban;chu-ky",',
  'single,Dao động cơ,"Trong dao động điều hòa, đại lượng nào không đổi theo thời gian?","Biên độ","Li độ","Vận tốc","Gia tốc",A,false,"ly-thuyet",',
  'single,Sóng cơ,"Bước sóng λ là khoảng cách giữa hai điểm gần nhau nhất trên phương truyền sóng mà dao động:","Cùng pha","Ngược pha","Vuông pha","Lệch pha π/4",A,false,"sóng-cơ",',
  'single,Sóng cơ,"Sóng cơ truyền được trong các môi trường nào sau đây?","Rắn","Lỏng","Khí","Tất cả các đáp án trên đều đúng",D,true,"giu-thu-tu",',
  'single,Điện xoay chiều,"Đơn vị của cảm kháng ZL trong mạch điện xoay chiều là:","Ôm (Ω)","Hăng-ri (H)","Fara (F)","Vôn (V)",A,false,"don-vi",',
  'single,Điện xoay chiều,"Quan sát đồ thị u(t) và i(t), mạch đang ở trạng thái:","Cộng hưởng điện","Cảm kháng lớn hơn dung kháng","Dung kháng lớn hơn cảm kháng","Thuần điện trở",A,false,"do-thi",',
  'single,Dao động cơ,"Câu này thiếu đáp án đúng để kiểm tra cảnh báo.","Phương án 1","Phương án 2","Phương án 3","Phương án 4",,false,"loi-mau",',
  'true_false,Sóng cơ,"Sóng ngang truyền được trong chất lỏng lý tưởng (chưa hỗ trợ loại câu này).","Đúng","Sai",,,A,true,"loai-chua-ho-tro",',
  'single,Quang học,"Hiện tượng tán sắc ánh sáng chứng minh ánh sáng trắng là:","Hỗn hợp nhiều ánh sáng đơn sắc","Sóng dọc","Dòng electron","Sóng cơ học",A,false,"quang-hoc",',
  'single,Quang học,"Chiết suất của nước đối với ánh sáng đơn sắc nào là lớn nhất?","Đỏ","Vàng","Lục","Tím",D,false,"quang-hoc",',
  'single,Vật lý hạt nhân,"Hạt nhân nguyên tử được cấu tạo bởi:","Proton và neutron","Proton và electron","Neutron và electron","Chỉ có proton",A,false,"hat-nhan",',
  'single,Vật lý hạt nhân,"Hạt nhân nguyên tử được cấu tạo bởi","Proton và neutron","Proton và electron","Neutron và electron","Chỉ có proton",A,false,"hat-nhan",',
  'single,Vật lý hạt nhân,"Dòng bị lỗi chỉ có 1 phương án.","Chỉ có A",,,,A,false,"loi-mau",',
].join("\n");
