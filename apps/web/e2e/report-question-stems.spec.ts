import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").trim();
  const rows: string[][] = [];
  for (const line of clean.split(/\r?\n/)) {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    rows.push(cells);
  }
  return rows;
}

function make12QuestionCsv(): { csv: string; markers: string[] } {
  const markers = Array.from({ length: 12 }, (_, i) => `Câu mẫu số ${String(i + 1).padStart(2, "0")}`);
  const lines = [
    "type,topic,question,A,B,C,D,answer,keep_order,tags,ghi_chu",
    ...markers.map(
      (marker, i) =>
        `single,ChuDe${(i % 3) + 1},"${marker}: Nội dung kiểm tra thứ tự mã đề","Đáp án A${i + 1}","Đáp án B${i + 1}","Đáp án C${i + 1}","Đáp án D${i + 1}",A,false,"",`,
    ),
  ];
  return { csv: lines.join("\n"), markers };
}

function stemPositionMapFromVariantCsv(csvText: string, markers: string[]): Map<string, number> {
  const rows = parseCsvRows(csvText);
  const header = rows[0] ?? [];
  const posCol = header.findIndex((c) => /pos|cau|position|stt/i.test(c));
  const stemCol = header.findIndex((c) => /question|stem|noi_dung/i.test(c));
  const map = new Map<string, number>();
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r]!;
    const pos = posCol >= 0 ? Number(row[posCol]) : r;
    const stem = stemCol >= 0 ? row[stemCol] ?? "" : row.join(" ");
    for (const marker of markers) {
      if (stem.includes(marker)) {
        map.set(marker, pos);
      }
    }
  }
  return map;
}

test("báo cáo bài giấy hiện 'Câu n' và đầu nội dung câu hỏi ở cả bảng và bản HTML xuất ra", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Quy trình làm việc" })).toBeVisible();
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const ready = db.objectStoreNames.contains("bank_questions") && db.objectStoreNames.contains("exams");
    db.close();
    return ready;
  });

  const csvBank = [
    "type,topic,question,A,B,C,D,answer,keep_order,tags,ghi_chu",
    'single,Toán,"Câu hỏi thử <script>alert(1)</script> nội dung rất dài để kiểm tra cắt ở khoảng tám mươi ký tự hiển thị trên bảng báo cáo giáo viên","Một","Hai","Ba","Bốn",A,false,"",',
    'single,Vật lý,"Chu kỳ dao động của con lắc lò xo là gì?","2pi/w","w/2pi","1/w","2pw",A,false,"",',
  ].join("\n");

  await page.locator('input[type="file"]').first().setInputFiles({
    name: "de-thu-stem.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvBank, "utf8"),
  });
  await expect(page.getByText(/Đã nhập 2 câu từ de-thu-stem\.csv/)).toBeVisible();

  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Xem báo cáo/ }).click();
  await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();

  const paperCsv = [
    "student_code,variant_code,1,2",
    "HS-01,101,A,A",
    "HS-02,101,B,A",
  ].join("\n");

  await page.locator("#paper-csv-input").setInputFiles({
    name: "bai-giay-stem.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(paperCsv, "utf8"),
  });

  const table = page.getByTestId("report-items-table");
  await expect(table).toContainText("Câu 1:");
  await expect(table).toContainText("Câu hỏi thử <script>alert(1)</script>");
  await expect(table).toContainText("Câu 2: Chu kỳ dao động của con lắc lò xo là gì?");

  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất HTML" }).click(),
  ]);
  const html = await readFile((await htmlDownload.path())!, "utf8");
  expect(html).toContain("Câu 1:");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(html).not.toContain("<script>alert(1)</script>");
  expect(html).toContain("Câu 2: Chu kỳ dao động của con lắc lò xo là gì?");
});

test("báo cáo bài giấy 1 mã trộn (12 câu): 'Câu n' khớp vị trí trong đề 101, không dùng thứ tự dòng", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Quy trình làm việc" })).toBeVisible();
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const ready = db.objectStoreNames.contains("bank_questions") && db.objectStoreNames.contains("exams");
    db.close();
    return ready;
  });
  const { csv, markers } = make12QuestionCsv();

  await page.locator('input[type="file"]').first().setInputFiles({
    name: "de-12-cau.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
  await expect(page.getByText(/Đã nhập 12 câu từ de-12-cau\.csv/)).toBeVisible();

  // Trộn 1 mã đề 101 với seed cố định.
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Trộn đề/ }).click();
  await page.locator("#mix-variant-count").fill("1");
  await page.locator("#mix-seed").fill("thu-vi-tri-1-ma");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByRole("button", { name: "Xuất CSV mã 101" })).toBeVisible();

  const [v101Download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất CSV mã 101" }).click(),
  ]);
  const pos101 = stemPositionMapFromVariantCsv(await readFile((await v101Download.path())!, "utf8"), markers);
  expect(pos101.size).toBe(12);

  // Mở báo cáo và nhập CSV bài giấy 2 học sinh đều làm mã 101.
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Xem báo cáo/ }).click();
  const cols = Array.from({ length: 12 }, (_, i) => String(i + 1)).join(",");
  const ansA = Array.from({ length: 12 }, () => "A").join(",");
  const ansB = Array.from({ length: 12 }, () => "B").join(",");
  await page.locator("#paper-csv-input").setInputFiles({
    name: "bai-giay-1-ma.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [`student_code,variant_code,${cols}`, `HS-01,101,${ansA}`, `HS-02,101,${ansB}`].join("\n"),
      "utf8",
    ),
  });

  const rows = page.getByTestId("report-items-table").locator("tbody tr");
  await expect(rows).toHaveCount(12);

  let mismatchWithRowIndex = 0;
  for (let i = 0; i < 12; i += 1) {
    const firstCell = await rows.nth(i).locator("td").first().innerText();
    const matchedMarker = markers.find((m) => firstCell.includes(m));
    expect(matchedMarker, `Row ${i + 1} missing marker: ${firstCell}`).toBeTruthy();
    const expectedPos = pos101.get(matchedMarker!)!;
    expect(firstCell).toContain(`Câu ${expectedPos}: ${matchedMarker}`);
    if (expectedPos !== i + 1) mismatchWithRowIndex += 1;
  }
  expect(mismatchWithRowIndex).toBeGreaterThan(0);

  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất HTML" }).click(),
  ]);
  const html = await readFile((await htmlDownload.path())!, "utf8");
  for (const [marker, pos] of pos101.entries()) {
    expect(html).toContain(`Câu ${pos}: ${marker}`);
  }
});

test("báo cáo bài giấy 2 mã trộn (12 câu): hiện dòng phụ theo từng mã đề có trong nguồn", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Quy trình làm việc" })).toBeVisible();
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const ready = db.objectStoreNames.contains("bank_questions") && db.objectStoreNames.contains("exams");
    db.close();
    return ready;
  });
  const { csv, markers } = make12QuestionCsv();

  await page.locator('input[type="file"]').first().setInputFiles({
    name: "de-12-cau-2-ma.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
  await expect(page.getByText(/Đã nhập 12 câu từ de-12-cau-2-ma\.csv/)).toBeVisible();

  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Trộn đề/ }).click();
  await page.locator("#mix-variant-count").fill("2");
  await page.locator("#mix-seed").fill("thu-vi-tri-2-ma");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByRole("button", { name: "Xuất CSV mã 101" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Xuất CSV mã 102" })).toBeVisible();

  const [v101Download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất CSV mã 101" }).click(),
  ]);
  const [v102Download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất CSV mã 102" }).click(),
  ]);
  const pos101 = stemPositionMapFromVariantCsv(await readFile((await v101Download.path())!, "utf8"), markers);
  const pos102 = stemPositionMapFromVariantCsv(await readFile((await v102Download.path())!, "utf8"), markers);
  expect(pos101.size).toBe(12);
  expect(pos102.size).toBe(12);

  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Xem báo cáo/ }).click();
  const cols = Array.from({ length: 12 }, (_, i) => String(i + 1)).join(",");
  const ansA = Array.from({ length: 12 }, () => "A").join(",");
  const ansB = Array.from({ length: 12 }, () => "B").join(",");
  await page.locator("#paper-csv-input").setInputFiles({
    name: "bai-giay-2-ma.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [`student_code,variant_code,${cols}`, `HS-01,101,${ansA}`, `HS-02,102,${ansB}`].join("\n"),
      "utf8",
    ),
  });

  const rows = page.getByTestId("report-items-table").locator("tbody tr");
  await expect(rows).toHaveCount(12);

  for (let i = 0; i < 12; i += 1) {
    const firstCell = await rows.nth(i).locator("td").first().innerText();
    const matchedMarker = markers.find((m) => firstCell.includes(m));
    expect(matchedMarker).toBeTruthy();
    const expectedSubline = `101: câu ${pos101.get(matchedMarker!)!} · 102: câu ${pos102.get(matchedMarker!)!}`;
    expect(firstCell).not.toMatch(/^Câu \d+:/);
    expect(firstCell).toContain(expectedSubline);
  }

  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất HTML" }).click(),
  ]);
  const html = await readFile((await htmlDownload.path())!, "utf8");
  for (const marker of markers) {
    expect(html).toContain(`101: câu ${pos101.get(marker)!} · 102: câu ${pos102.get(marker)!}`);
  }
});

test("báo cáo phiên trực tiếp (online, 12 câu trộn): 'Câu n' khớp vị trí trong đề 101", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Quy trình làm việc" })).toBeVisible();
  await page.waitForFunction(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const ready = db.objectStoreNames.contains("bank_questions") && db.objectStoreNames.contains("exams");
    db.close();
    return ready;
  });

  // Seed IndexedDB với kho 12 câu, 1 đề trộn (mã 101 đảo thứ tự so với question_id),
  // 1 phiên trực tiếp (không có exam_id để mô phỏng đúng LiveView hiện tại) và 1 bài nộp đã kéo về.
  const expected = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const bankId = "default";
    const sortedIds = Array.from({ length: 12 }, (_, i) => `online-q-${String(i + 1).padStart(2, "0")}`);
    const shuffledIds = [
      "online-q-09", "online-q-04", "online-q-12", "online-q-01",
      "online-q-07", "online-q-11", "online-q-02", "online-q-10",
      "online-q-05", "online-q-08", "online-q-03", "online-q-06",
    ];
    const now = "2026-12-25T08:00:00.000Z";
    const questions = sortedIds.map((id, i) => ({
      id,
      bank_id: bankId,
      type: "single",
      stem: [{ kind: "text", text: `Câu online ${String(i + 1).padStart(2, "0")}: Kiểm tra vị trí` }],
      options: ["A", "B", "C", "D"].map((opt) => ({
        id: opt,
        content: [{ kind: "text", text: `Phương án ${opt}` }],
      })),
      correct: ["A"],
      keep_option_order: false,
      topic: "Vật lý",
      tags: [],
      source: { file: "online.csv", locator: `row ${i + 2}` },
      simhash: `00000000000000${String(i).padStart(2, "0")}`,
      low_confidence_hash: false,
      has_media: false,
      has_ole_equation: false,
    }));

    const exam = {
      id: "exam-online-101",
      bank_id: bankId,
      title: "Đề online 12 câu",
      mix_config: {
        variant_count: 1,
        seed: "online-seed",
        balance_topics: false,
        lock_groups: [],
        variant_prefix: "10",
        start_code: 101,
      },
      variants: [
        {
          variant_code: "101",
          seed: "online-seed",
          items: shuffledIds.map((id, idx) => ({
            position: idx + 1,
            question_id: id,
            option_order: ["A", "B", "C", "D"],
          })),
        },
      ],
      answer_key: {
        exam_id: "exam-online-101",
        variants: { "101": shuffledIds.map(() => "A") },
      },
      created_at: now,
    };

    const answers: Record<string, { correct: string[] }> = {};
    for (const id of sortedIds) answers[id] = { correct: ["A"] };
    const session = {
      session_id: "sess-online-101",
      teacher_token: "tok-test",
      key_string: "key-test",
      relay_base: "http://127.0.0.1:4230",
      join_link: "http://127.0.0.1:4230/#sess-online-101",
      title: "Phiên kiểm tra vị trí câu",
      variant_code: "101",
      ends_at: "2026-12-25T09:00:00.000Z",
      expires_at: "2026-12-26T09:00:00.000Z",
      created_at: now,
      status: "open",
      revealed: false,
      question_count: 12,
      reveal_payload: { answers },
      cursor: "1",
    };

    const attempt = {
      session_id: "sess-online-101",
      attempt_id: "att-online-01",
      student_code: "HS-ONLINE-01",
      seq: 1,
      submitted: true,
      answered_count: 12,
      total_count: 12,
      events: shuffledIds.map((id, idx) => ({
        attempt_id: "att-online-01",
        student_code: "HS-ONLINE-01",
        variant_code: "101",
        question_id: id,
        selected: idx % 2 === 0 ? "A" : "B",
        answered_at: now,
      })),
    };

    const tx = db.transaction(["bank_questions", "exams", "sessions", "attempts"], "readwrite");
    for (const q of questions) tx.objectStore("bank_questions").put(q);
    tx.objectStore("exams").put(exam);
    tx.objectStore("sessions").put(session);
    tx.objectStore("attempts").put(attempt);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    return shuffledIds.map((id, idx) => ({
      id,
      pos: idx + 1,
      marker: `Câu online ${String(Number(id.slice(-2))).padStart(2, "0")}: Kiểm tra vị trí`,
    }));
  });

  await page.reload();
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Xem báo cáo/ }).click();
  await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();
  await expect(page.getByTestId("report-items-table").locator("tbody tr")).toHaveCount(12);

  const tableText = await page.getByTestId("report-items-table").innerText();
  for (const item of expected) {
    expect(tableText).toContain(`Câu ${item.pos}: ${item.marker}`);
  }
  // Xác nhận cụ thể online-q-01 đang ở vị trí 4 trên đề 101 (không phải Câu 1 theo thứ tự dòng).
  expect(tableText).toContain("Câu 4: Câu online 01: Kiểm tra vị trí");
  expect(tableText).not.toContain("Câu 1: Câu online 01: Kiểm tra vị trí");

  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất HTML" }).click(),
  ]);
  const html = await readFile((await htmlDownload.path())!, "utf8");
  for (const item of expected) {
    expect(html).toContain(`Câu ${item.pos}: ${item.marker}`);
  }
});
