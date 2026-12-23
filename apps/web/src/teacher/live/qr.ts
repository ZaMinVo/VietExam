// Bộ mã hóa QR Code Model 2 tối giản bằng TypeScript thuần (không thêm thư viện).
// Hỗ trợ chế độ Byte, mức sửa lỗi L, phiên bản 1–8 (tối đa 192 byte UTF-8), mặt nạ 0.

interface VersionSpec {
  version: number;
  size: number;
  totalDataCodewords: number;
  ecCodewordsPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  alignment: readonly number[];
  byteCapacity: number;
}

// Bảng thông số chuẩn ISO/IEC 18004 cho ECC Level L, phiên bản 1–8.
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, totalDataCodewords: 19, ecCodewordsPerBlock: 7, g1Blocks: 1, g1Data: 19, g2Blocks: 0, g2Data: 0, alignment: [], byteCapacity: 17 },
  { version: 2, size: 25, totalDataCodewords: 34, ecCodewordsPerBlock: 10, g1Blocks: 1, g1Data: 34, g2Blocks: 0, g2Data: 0, alignment: [6, 18], byteCapacity: 32 },
  { version: 3, size: 29, totalDataCodewords: 55, ecCodewordsPerBlock: 15, g1Blocks: 1, g1Data: 55, g2Blocks: 0, g2Data: 0, alignment: [6, 22], byteCapacity: 53 },
  { version: 4, size: 33, totalDataCodewords: 80, ecCodewordsPerBlock: 20, g1Blocks: 1, g1Data: 80, g2Blocks: 0, g2Data: 0, alignment: [6, 26], byteCapacity: 78 },
  { version: 5, size: 37, totalDataCodewords: 108, ecCodewordsPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0, alignment: [6, 30], byteCapacity: 106 },
  { version: 6, size: 41, totalDataCodewords: 136, ecCodewordsPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 0, g2Data: 0, alignment: [6, 34], byteCapacity: 134 },
  { version: 7, size: 45, totalDataCodewords: 156, ecCodewordsPerBlock: 20, g1Blocks: 2, g1Data: 78, g2Blocks: 0, g2Data: 0, alignment: [6, 22, 38], byteCapacity: 154 },
  { version: 8, size: 49, totalDataCodewords: 194, ecCodewordsPerBlock: 24, g1Blocks: 2, g1Data: 97, g2Blocks: 0, g2Data: 0, alignment: [6, 24, 42], byteCapacity: 192 },
];

// Chuỗi format BCH(15,5) cho ECC L (01) + Mask 0 (000) sau XOR 0x5412.
const FORMAT_BITS_L_M0 = 0x77c4;

// Chuỗi version BCH(18,6) cho phiên bản 7 và 8.
const VERSION_BITS: Readonly<Record<number, number>> = {
  7: 0x07c94,
  8: 0x085bc,
};

// Bảng mũ và log trên GF(256) với đa thức nguyên thủy 0x11d.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j++) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = (data[i] ?? 0) ^ (rem[0] ?? 0);
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      rem[j] = (rem[j] ?? 0) ^ gfMul(gen[j + 1] ?? 0, factor);
    }
  }
  return rem;
}

function pickVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    if (byteLength <= spec.byteCapacity) return spec;
  }
  throw new RangeError(`Nội dung QR quá dài (${byteLength} byte, tối đa 192 byte).`);
}

function pushBits(bits: number[], value: number, count: number): void {
  for (let i = count - 1; i >= 0; i--) {
    bits.push((value >>> i) & 1);
  }
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  // Chế độ Byte: 0100.
  pushBits(bits, 0b0100, 4);
  // Version 1–9 dùng 8 bit cho độ dài byte.
  pushBits(bits, bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bits, bytes[i] ?? 0, 8);
  }

  const maxBits = spec.totalDataCodewords * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  pushBits(bits, 0, terminator);

  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.totalDataCodewords);
  let pos = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) {
      val = (val << 1) | (bits[i + j] ?? 0);
    }
    codewords[pos++] = val;
  }

  // Pad bytes luân phiên 0xEC, 0x11.
  let padToggle = true;
  while (pos < spec.totalDataCodewords) {
    codewords[pos++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return codewords;
}

function interleaveBlocks(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.g1Blocks; i++) {
    const slice = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecCodewordsPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const slice = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecCodewordsPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i] ?? 0);
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i++) {
    for (const block of ecBlocks) {
      if (i < block.length) out.push(block[i] ?? 0);
    }
  }
  return new Uint8Array(out);
}

export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersion(bytes.byteLength);
  const size = spec.size;

  const modules: boolean[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => false));

  const setModule = (row: number, col: number, dark: boolean, isFunction = false) => {
    const mr = modules[row];
    const rr = reserved[row];
    if (!mr || !rr || col < 0 || col >= size) return;
    mr[col] = dark;
    if (isFunction) rr[col] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setModule(rr, cc, inBox && (isBorder || isCenter), true);
      }
    }
  };

  const drawAlignment = (centerR: number, centerC: number) => {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        setModule(centerR + r, centerC + c, dark, true);
      }
    }
  };

  // Finder patterns (3 góc).
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns (bỏ qua vị trí chồng lên finder).
  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      const overlapsFinder =
        (r < 9 && c < 9) || (r < 9 && c > size - 10) || (r > size - 10 && c < 9);
      if (!overlapsFinder) drawAlignment(r, c);
    }
  }

  // Dark module cố định theo chuẩn ISO.
  setModule(4 * spec.version + 9, 8, true, true);

  // Giữ chỗ vùng format info.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8]![size - 1 - i] = true;
    if (i < 7) reserved[size - 1 - i]![8] = true;
  }

  // Giữ chỗ và vẽ version info (chỉ phiên bản ≥ 7).
  const verBits = VERSION_BITS[spec.version];
  if (verBits !== undefined) {
    for (let i = 0; i < 18; i++) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + size - 11;
      setModule(a, b, bit, true);
      setModule(b, a, bit, true);
    }
  }

  // Mã hóa dữ liệu và đặt theo đường zig-zag từ phải sang trái.
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const fullStream = interleaveBlocks(dataCodewords, spec);
  const dataBits: number[] = [];
  for (let i = 0; i < fullStream.length; i++) {
    pushBits(dataBits, fullStream[i] ?? 0, 8);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--; // Bỏ qua cột timing.
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[row]?.[c]) continue;
        const bit = bitIdx < dataBits.length ? (dataBits[bitIdx++] ?? 0) : 0;
        // Mặt nạ 0: đảo bit khi (row + col) % 2 === 0.
        const masked = (row + c) % 2 === 0 ? bit ^ 1 : bit;
        setModule(row, c, masked === 1, false);
      }
    }
    upward = !upward;
  }

  // Vẽ format info bits (ECC L + Mask 0).
  const getFormatBit = (i: number) => ((FORMAT_BITS_L_M0 >>> i) & 1) === 1;
  // Bản 1 (góc trên-trái).
  for (let i = 0; i <= 5; i++) setModule(8, i, getFormatBit(14 - i), true);
  setModule(8, 7, getFormatBit(8), true);
  setModule(8, 8, getFormatBit(7), true);
  setModule(7, 8, getFormatBit(6), true);
  for (let i = 0; i <= 5; i++) setModule(5 - i, 8, getFormatBit(5 - i), true);

  // Bản 2 (dưới-trái & trên-phải).
  for (let i = 0; i <= 6; i++) setModule(size - 1 - i, 8, getFormatBit(14 - i), true);
  for (let i = 0; i <= 7; i++) setModule(8, size - 8 + i, getFormatBit(7 - i), true);

  return { version: spec.version, size, modules };
}

export function qrToSvgMarkup(text: string, margin = 4): string {
  const { size, modules } = encodeQr(text);
  const viewSize = size + margin * 2;
  const rects: string[] = [];
  for (let r = 0; r < size; r++) {
    const row = modules[r];
    if (!row) continue;
    for (let c = 0; c < size; c++) {
      if (row[c]) {
        rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/><g fill="#111827">${rects.join("")}</g></svg>`;
}
