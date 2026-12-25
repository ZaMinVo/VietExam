export const MAX_SCAN_IMAGE_DIMENSION = 4000;

/**
 * Từ chối join_url_base do relay trả về nếu khác origin với relayBase người dùng nhập.
 * Ngăn relay cấu hình sai / độc hại điều hướng QR sang trang lạ để đánh cắp khóa `#k=`.
 */
export function assertSameOriginJoinUrl(joinUrlBase: string, relayBase: string): string {
  let joinParsed: URL;
  let relayParsed: URL;
  try {
    relayParsed = new URL(relayBase);
  } catch {
    throw new Error("Địa chỉ máy chủ relay không hợp lệ.");
  }
  try {
    joinParsed = new URL(joinUrlBase);
  } catch {
    throw new Error("Máy chủ relay trả về đường dẫn quét mã (join_url_base) không hợp lệ.");
  }
  if (joinParsed.origin !== relayParsed.origin) {
    throw new Error(
      `Từ chối tạo mã QR: đường dẫn máy chủ trả về (${joinParsed.origin}) khác địa chỉ relay đã nhập (${relayParsed.origin}).`,
    );
  }
  return joinUrlBase.replace(/\/+$/, "");
}

/**
 * Kiểm magic bytes JPEG (`FF D8 FF`) và duyệt nghiêm ngặt header JPEG tới SOS (`0xDA`)
 * TRƯỚC khi giao cho trình duyệt giải nén (chống PNG giả mạo, marker lách `FF 00`,
 * nhiều SOF, hoặc bom pixel > 4000 px).
 */
export function validateJpegBytesAndDimensions(
  bytes: Uint8Array,
  maxDimension: number = MAX_SCAN_IMAGE_DIMENSION,
): { width: number; height: number } {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new Error("Tệp ảnh từ điện thoại không phải định dạng JPEG hợp lệ.");
  }

  let offset = 2;
  const len = bytes.byteLength;
  let sofDimensions: { width: number; height: number } | null = null;

  while (offset + 1 < len) {
    // Mọi đoạn trong header phải bắt đầu bằng byte marker 0xFF.
    if (bytes[offset] !== 0xff) {
      throw new Error("Cấu trúc ảnh JPEG không hợp lệ.");
    }
    while (offset < len && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= len) {
      throw new Error("Cấu trúc ảnh JPEG bị cắt cụt.");
    }
    const marker = bytes[offset]!;
    offset += 1;

    // SOF0..SOF15 (trừ DHT=0xC4, JPG=0xC8, DAC=0xCC).
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;

    // Chỉ chấp nhận các marker hợp lệ trong phần header trước SOS (ISO/IEC 10918-1).
    // Từ chối nghiêm ngặt 0x00 (byte-stuffing), 0x01, 0x02..0xBF, 0xC8, RST (0xD0..0xD7),
    // SOI lặp (0xD8), EOI trước SOS (0xD9), và 0xF0..0xFD.
    const isAllowedTableOrAppMarker =
      marker === 0xc4 || // DHT
      marker === 0xcc || // DAC
      (marker >= 0xdb && marker <= 0xdf) || // DQT, DNL, DRI, DHP, EXP
      (marker >= 0xe0 && marker <= 0xef) || // APP0..APP15
      marker === 0xfe; // COM

    if (!isSof && !isAllowedTableOrAppMarker && marker !== 0xda) {
      throw new Error(
        `Cấu trúc ảnh JPEG chứa marker không hợp lệ (0x${marker.toString(16).toUpperCase().padStart(2, "0")}).`,
      );
    }

    if (offset + 1 >= len) {
      throw new Error("Độ dài header JPEG bị cắt cụt.");
    }
    const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (segLen < 2 || offset + segLen > len) {
      throw new Error("Độ dài header JPEG không hợp lệ.");
    }

    if (marker === 0xda) {
      if (!sofDimensions) {
        throw new Error("Không tìm thấy SOF header trước dữ liệu ảnh JPEG.");
      }
      return sofDimensions;
    }

    if (isSof) {
      if (sofDimensions !== null) {
        throw new Error("Ảnh JPEG chứa nhiều SOF header không hợp lệ.");
      }
      if (segLen < 8) {
        throw new Error("Header kích thước JPEG bị cắt cụt.");
      }
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      if (width <= 0 || height <= 0) {
        throw new Error("Kích thước ảnh JPEG không hợp lệ.");
      }
      if (width > maxDimension || height > maxDimension) {
        throw new Error(
          `Ảnh quá lớn (${width}×${height} px, vượt giới hạn ${maxDimension} px mỗi chiều).`,
        );
      }
      sofDimensions = { width, height };
    }

    offset += segLen;
  }

  throw new Error("Không đọc được kích thước từ header ảnh JPEG.");
}
