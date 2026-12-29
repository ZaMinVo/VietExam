import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { importDocx } from "@vietexam/core/import/docx";

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const A_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const WP_NS = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const PIC_NS = 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function p(inner: string): string {
  return `<w:p>${inner}</w:p>`;
}

function rText(text: string, rPr = ""): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${escaped}</w:t></w:r>`;
}

function makeDocx(
  bodyXml: string,
  opts?: {
    extra?: Record<string, Uint8Array>;
    rels?: string;
    contentTypes?: string;
    level?: 0 | 6;
  },
): Uint8Array {
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_NS} ${R_NS}><w:body>${bodyXml}</w:body></w:document>`;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      opts?.contentTypes ??
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(docXml),
    ...(opts?.rels ? { "word/_rels/document.xml.rels": strToU8(opts.rels) } : {}),
    ...(opts?.extra ?? {}),
  };
  return zipSync(files, { level: opts?.level ?? 0 });
}

// 1x1 PNG hợp lệ (tối thiểu)
const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makeDrawing(rId: string): string {
  return `<w:r><w:drawing><wp:inline ${WP_NS}><a:graphic ${A_NS}><a:graphicData><pic:pic ${PIC_NS}><pic:blipFill><a:blip ${R_NS} r:embed="${rId}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

function makeStandardQ(num: number, correctIdx = 0, stem = "Câu hỏi mẫu?"): string {
  const letters = ["A", "B", "C", "D"];
  const opts = letters
    .map((l, i) =>
      p(rText(`${l}. `, i === correctIdx ? "<w:u w:val=\"single\"/>" : "") + rText(`Giá trị ${l}`)),
    )
    .join("");
  return p(rText(`Câu ${num}. ${stem}`)) + opts;
}

describe("docx-import", () => {
  describe("Giới hạn và từ chối tệp", () => {
    it("Tệp hợp lệ trả câu hỏi", () => {
      const bytes = makeDocx(makeStandardQ(1, 1, "Thủ đô của Việt Nam là gì?"));
      const res = importDocx(bytes, "de.docx");
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0]?.correct).toEqual(["B"]);
    });

    it("Macro: chứa word/vbaProject.bin trả rỗng kèm một cảnh báo error", () => {
      const bytes = makeDocx(makeStandardQ(1, 0), {
        extra: { "word/vbaProject.bin": new Uint8Array([1, 2, 3]) },
      });
      const res = importDocx(bytes, "macro.docx");
      expect(res.questions).toEqual([]);
      expect(res.warnings.filter((w) => w.severity === "error")).toHaveLength(1);
    });

    it("Zip bomb: tổng giải nén vượt 100 MB trả ZIP_BOMB", () => {
      // Nén mạnh 101 MB byte 0 để tệp zip nhỏ hơn 20 MB nhưng giải nén vượt 100 MB.
      const huge = new Uint8Array(101 * 1024 * 1024);
      const bytes = makeDocx(makeStandardQ(1, 0), {
        extra: { "word/padding.bin": huge },
        level: 6,
      });
      expect(bytes.byteLength).toBeLessThan(20 * 1024 * 1024);
      const res = importDocx(bytes, "bomb.docx");
      expect(res.questions).toEqual([]);
      expect(res.warnings[0]).toMatchObject({ code: "ZIP_BOMB", severity: "error" });
    }, 60_000); // Nén 101 MB: quá 5 giây khi máy tải cao.

    it("Tệp quá 20 MB trả FILE_TOO_LARGE", () => {
      const tooBig = new Uint8Array(20 * 1024 * 1024 + 1);
      const res = importDocx(tooBig, "big.docx");
      expect(res.questions).toEqual([]);
      expect(res.warnings[0]).toMatchObject({ code: "FILE_TOO_LARGE", severity: "error" });
    });

    it("Tệp OLE / .doc cũ trả UNKNOWN_FORMAT", () => {
      const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      const res = importDocx(ole, "old.doc");
      expect(res.questions).toEqual([]);
      expect(res.warnings[0]).toMatchObject({ code: "UNKNOWN_FORMAT", severity: "error" });
    });

    it("Từ chối đuôi .docm/.dotm, thiếu word/document.xml, có DOCTYPE, tên mục zip không an toàn", () => {
      const valid = makeDocx(makeStandardQ(1, 0));
      expect(importDocx(valid, "bad.docm").warnings[0]?.severity).toBe("error");
      expect(importDocx(valid, "bad.dotm").warnings[0]?.severity).toBe("error");

      const noDoc = zipSync({ "[Content_Types].xml": strToU8("<Types/>") });
      expect(importDocx(noDoc, "nodoc.docx").warnings[0]?.severity).toBe("error");

      const withDoctype = zipSync({
        "[Content_Types].xml": strToU8("<Types/>"),
        "word/document.xml": strToU8('<!DOCTYPE foo><w:document><w:body/></w:document>'),
      });
      expect(importDocx(withDoctype, "doctype.docx").warnings[0]?.severity).toBe("error");

      const unsafeZip = zipSync({
        "[Content_Types].xml": strToU8("<Types/>"),
        "word/document.xml": strToU8(`<w:document ${W_NS}><w:body/></w:document>`),
        "../evil.xml": strToU8("<x/>"),
      });
      expect(importDocx(unsafeZip, "evil.docx").warnings[0]?.severity).toBe("error");
    });
  });

  describe("Nhận câu và phương án", () => {
    it("Bốn phương án một dòng phân tách bằng tab", () => {
      const body =
        p(rText("Câu 1. Chọn số chẵn?")) +
        p(rText("A. 1\t") + rText("B. 2", '<w:u w:val="single"/>') + rText("\tC. 3\tD. 4"));
      const res = importDocx(makeDocx(body), "tab.docx");
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0]?.options).toHaveLength(4);
      expect(res.questions[0]?.correct).toEqual(["B"]);
    });

    it("Thiếu D: bỏ câu và báo OPTION_COUNT", () => {
      const body =
        p(rText("Câu 1. Chỉ có ba phương án?")) +
        p(rText("A. 1", '<w:u w:val="single"/>')) +
        p(rText("B. 2")) +
        p(rText("C. 3"));
      const res = importDocx(makeDocx(body), "three.docx");
      expect(res.questions).toEqual([]);
      expect(res.warnings.some((w) => w.code === "OPTION_COUNT")).toBe(true);
    });

    it("Nhảy số: Câu 1 rồi Câu 3 báo NUMBERING_GAP", () => {
      const body = makeStandardQ(1, 0) + makeStandardQ(3, 1);
      const res = importDocx(makeDocx(body), "gap.docx");
      expect(res.questions).toHaveLength(2);
      expect(res.warnings.some((w) => w.code === "NUMBERING_GAP")).toBe(true);
    });
  });

  describe("Nhận đáp án", () => {
    it("Gạch chân chữ cái C cho correct=['C']", () => {
      const res = importDocx(makeDocx(makeStandardQ(1, 2)), "u.docx");
      expect(res.questions[0]?.correct).toEqual(["C"]);
    });

    it("Bảng đáp án và gạch chân lệch báo ANSWER_TABLE_MISMATCH", () => {
      const table = `<w:tbl><w:tr><w:tc>${p(rText("Câu"))}</w:tc><w:tc>${p(rText("1"))}</w:tc></w:tr><w:tr><w:tc>${p(rText("Đáp án"))}</w:tc><w:tc>${p(rText("B"))}</w:tc></w:tr></w:tbl>`;
      const body = makeStandardQ(1, 0) + p(rText("Bảng đáp án")) + table;
      const res = importDocx(makeDocx(body), "mismatch.docx");
      expect(res.warnings.some((w) => w.code === "ANSWER_TABLE_MISMATCH")).toBe(true);
    });

    it("Chỉ tô đậm đáp án báo UNSUPPORTED_ANSWER_MARK", () => {
      const body =
        p(rText("Câu 1. Đậm?")) +
        p(rText("A. 1", "<w:b/>")) +
        p(rText("B. 2")) +
        p(rText("C. 3")) +
        p(rText("D. 4"));
      const res = importDocx(makeDocx(body), "bold.docx");
      expect(res.warnings.some((w) => w.code === "UNSUPPORTED_ANSWER_MARK")).toBe(true);
    });
  });

  describe("Cấu trúc tài liệu", () => {
    it("Có chương: 'Chương 2: Hàm số' gắn chapter cho các câu sau", () => {
      const body = p(rText("Chương 2: Hàm số")) + makeStandardQ(5, 0);
      const res = importDocx(makeDocx(body), "chap.docx");
      expect(res.questions[0]?.chapter).toContain("Chương 2");
    });

    it("Phương án 'Cả A và B' bật keep_option_order=true", () => {
      const body =
        p(rText("Câu 1. Chọn đúng?")) +
        p(rText("A. Một")) +
        p(rText("B. Hai")) +
        p(rText("C. Cả A và B", '<w:u w:val="single"/>')) +
        p(rText("D. Khác"));
      const res = importDocx(makeDocx(body), "keep.docx");
      expect(res.questions[0]?.keep_option_order).toBe(true);
    });

    it("Phần tự luận: không nhập các câu sau và có UNSUPPORTED_SECTION", () => {
      const body = makeStandardQ(1, 0) + p(rText("Tự luận")) + makeStandardQ(2, 0);
      const res = importDocx(makeDocx(body), "essay.docx");
      expect(res.questions).toHaveLength(1);
      expect(res.warnings.some((w) => w.code === "UNSUPPORTED_SECTION")).toBe(true);
    });
  });

  describe("Nội dung giàu định dạng", () => {
    const imgRels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img1.png"/></Relationships>`;

    it("Câu có ảnh PNG: media chứa một mục đã đổi tên, has_media=true", () => {
      const body =
        p(rText("Câu 1. Xem hình ") + makeDrawing("rImg1")) +
        p(rText("A. 1", '<w:u w:val="single"/>')) +
        p(rText("B. 2")) +
        p(rText("C. 3")) +
        p(rText("D. 4"));
      const res = importDocx(
        makeDocx(body, {
          rels: imgRels,
          extra: { "word/media/img1.png": PNG_1X1 },
        }),
        "img.docx",
      );
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0]?.has_media).toBe(true);
      expect(Object.keys(res.media)).toHaveLength(1);
      const renamed = Object.keys(res.media)[0]!;
      expect(renamed).toMatch(/^word\/media\/\d+-[0-9a-f]+\.png$/);
    });

    it("Cùng byte ảnh ở hai câu chỉ tạo một tên media duy nhất", () => {
      const rels2 = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/><Relationship Id="rImg2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/b.png"/></Relationships>`;
      const q = (n: number, rId: string) =>
        p(rText(`Câu ${n}. Xem hình `) + makeDrawing(rId)) +
        p(rText("A. 1", '<w:u w:val="single"/>')) +
        p(rText("B. 2")) +
        p(rText("C. 3")) +
        p(rText("D. 4"));
      const res = importDocx(
        makeDocx(q(1, "rImg1") + q(2, "rImg2"), {
          rels: rels2,
          extra: { "word/media/a.png": PNG_1X1, "word/media/b.png": PNG_1X1 },
        }),
        "dup-img.docx",
      );
      expect(Object.keys(res.media)).toHaveLength(1);
    });

    it("Ảnh liên kết ngoài: không tải và báo UNREADABLE_MEDIA", () => {
      const extRels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.invalid/pic.png" TargetMode="External"/></Relationships>`;
      const body =
        p(rText("Câu 1. Ảnh ngoài ") + makeDrawing("rExt")) +
        p(rText("A. 1", '<w:u w:val="single"/>')) +
        p(rText("B. 2")) +
        p(rText("C. 3")) +
        p(rText("D. 4"));
      const res = importDocx(makeDocx(body, { rels: extRels }), "ext.docx");
      expect(Object.keys(res.media)).toHaveLength(0);
      expect(res.warnings.some((w) => w.code === "UNREADABLE_MEDIA")).toBe(true);
    });
  });
});
