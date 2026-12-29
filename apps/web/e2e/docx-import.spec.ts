import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { bankCount, openQuestion } from "./bank-view";

// Tệp .docx tự tạo trong bộ nhớ để kiểm thử luồng nhập qua Web Worker; không chép đề có bản quyền.
function createSampleDocx(): Buffer {
  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';
  const body =
    '<w:p><w:r><w:t>ĐỀ KIỂM TRA MẪU</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Môn: Vật lý</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">Câu 1. Đơn vị đo cường độ dòng điện là </w:t></w:r>' +
    '<w:r><w:object><v:shape><v:imagedata r:id="rId1"/></v:shape>' +
    '<o:OLEObject ProgID="Equation.DSMT4" r:id="rId2"/></w:object></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>A</w:t></w:r><w:r><w:t xml:space="preserve">. Ampe (A)</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>B. Vôn (V)</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>C. Ôm (Ω)</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>D. Jun (J)</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Câu 2. Trong chân không, tốc độ ánh sáng xấp xỉ bao nhiêu?</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>A. 3×10^6 m/s</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>B</w:t></w:r><w:r><w:t xml:space="preserve">. 3×10^8 m/s</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>C. 3×10^5 m/s</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>D. 3×10^10 m/s</w:t></w:r></w:p>';

  const zipped = zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="t" Target="media/image1.wmf"/>' +
        '<Relationship Id="rId2" Type="t" Target="embeddings/oleObject1.bin"/>' +
        "</Relationships>",
    ),
    "word/media/image1.wmf": new Uint8Array([1, 2, 3]),
    "word/embeddings/oleObject1.bin": new Uint8Array([4, 5]),
  });

  return Buffer.from(zipped);
}

test("nhập tệp .docx qua Web Worker → hiện số câu, cảnh báo OLE_OBJECT và nhãn có công thức", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Tải đề lên" })).toBeVisible();

  await page.locator("#file-upload").setInputFiles({
    name: "de-mau-ole.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: createSampleDocx(),
  });

  await expect(page.getByText(/Đã nhập 2 câu từ de-mau-ole\.docx/)).toBeVisible();
  const warningsTable = page.getByRole("table", { name: "Cảnh báo từ lần nhập gần nhất" });
  const oleRow = warningsTable.locator('tbody tr[data-code="OLE_OBJECT"][data-locator="para 3"]');
  await expect(oleRow).toBeVisible();
  await expect(oleRow).toContainText("Công thức hoặc đối tượng nhúng");
  await expect(oleRow).toContainText("Đoạn 3");

  await page.getByRole("button", { name: /^Kho câu hỏi/ }).click();
  await expect(bankCount(page, "2 câu")).toBeVisible();
  const rows = page.locator(".ve-q-row");
  await expect(rows).toHaveCount(2);
  const formulaTag = page.getByText("có công thức", { exact: true });
  for (let i = 0; i < 2 && !(await formulaTag.isVisible()); i++) await openQuestion(rows.nth(i));
  await expect(formulaTag).toBeVisible();
});
