// Change add-class-data-to-backup: phiếu đã quét và danh sách lớp trong tệp sao lưu. Toàn dữ liệu giả.
import { gunzipSync, gzipSync } from "node:zlib";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readBackup } from "../../apps/web/src/teacher/backup.ts";
import type { Api } from "./browser/entry.ts";
import { HAS_CHROMIUM, startBrowser } from "./browser/harness.ts";
import { backupBlob, emptyBackup } from "./stored-data-fixtures.ts";

declare const ve: Api;

const BROKEN = "Tệp sao lưu bị hỏng hoặc không phải của VietExam.";
const THUMB = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

const scan = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  fileName: `${id}.png`,
  source: "file",
  status: "confirmed",
  elapsedMs: 12,
  thumbnailUrl: THUMB,
  sheet: {
    questionCount: 1,
    studentCode: { value: "000111", uncertain: false, digits: [{ digit: 0, uncertain: false }] },
    variantCode: { value: null, uncertain: true, digits: [{ digit: null, uncertain: true, reason: "missing" }] },
    answers: [{ position: 1, selected: "A", uncertain: false, fills: [0.9, 0.1, 0.1, 0.1] }],
    blocked: false,
    corners: [{ x: 1, y: 2 }],
  },
  confirmed: { studentCode: "000111", variantCode: "101", answers: ["B"] },
  examId: "E1",
  manualConfirmed: true,
  errorCode: null,
  errorMessage: null,
  ...over,
});

const exam = (answer = "A") => ({
  id: "E1",
  bank_id: "default",
  title: "Đề giả",
  created_at: "2026-01-01T00:00:00.000Z",
  mix_config: { variant_count: 1, seed: "s", question_ids: [], locked_tail: [], shuffle_options: false, balance_topics: false },
  variants: [{ variant_code: "101", seed: "s", items: [{ position: 1, question_id: "q1", option_order: ["A", "B"] }] }],
  answer_key: { exam_id: "E1", variants: { "101": [answer] } },
});

const withClass = (entry: Record<string, unknown>) => ({
  ...emptyBackup(),
  exams: [exam()],
  class_data: [{ bank_id: "default", ...entry }],
});

describe("kiểm class_data (Node)", () => {
  it("đếm phiếu và danh sách trong phần xem trước; tệp cũ không có hai số này", async () => {
    const { summary } = await readBackup(backupBlob(withClass({ scans: [scan("a"), scan("b")], roster: "000111" })));
    expect(summary).toMatchObject({ scans: 2, rosters: 1 });
    const old = await readBackup(backupBlob(emptyBackup()));
    expect(old.summary).not.toHaveProperty("scans");
    expect(old.backup).not.toHaveProperty("class_data");
  });

  it("bỏ trường lạ ở mọi tầng", async () => {
    const dirty = scan("a", { la: 1 });
    Object.assign(dirty.sheet, { la: 1 });
    Object.assign(dirty.confirmed, { la: 1 });
    const { backup } = await readBackup(backupBlob(withClass({ scans: [dirty], la: 1 })));
    expect(backup.class_data).toEqual([{ bank_id: "default", scans: [scan("a")] }]);
  });

  it.each([
    ["ảnh không phải JPEG", withClass({ scans: [scan("a", { thumbnailUrl: "https://example.test/a.jpg" })] })],
    ["ảnh SVG", withClass({ scans: [scan("a", { thumbnailUrl: "data:image/svg+xml;base64,AAAA" })] })],
    ["base64 hỏng", withClass({ scans: [scan("a", { thumbnailUrl: "data:image/jpeg;base64,<x>" })] })],
    ["phiếu trùng id", withClass({ scans: [scan("a"), scan("a")] })],
    ["thiếu trường", withClass({ scans: [{ id: "a" }] })],
    ["kho không có", withClass({ bank_id: "khac", roster: "1" })],
    ["kho lặp", { ...emptyBackup(), class_data: [{ bank_id: "default" }, { bank_id: "default" }] }],
    ["không phải mảng", { ...emptyBackup(), class_data: {} }],
  ])("từ chối cả tệp: %s", async (_name, data) => {
    await expect(readBackup(backupBlob(data))).rejects.toThrow(BROKEN);
  });
});

const restore = (page: Page, data: unknown, mode: "merge" | "replace" = "merge") =>
  page.evaluate(
    async ({ bytes, mode }) => {
      const { backup } = await ve.backup.readBackup(new Blob([new Uint8Array(bytes)]));
      return ve.backup.restoreBackup(backup, mode);
    },
    { bytes: [...gzipSync(JSON.stringify(data))], mode },
  );

const exportFile = async (page: Page, includeResults: boolean) => {
  const bytes = await page.evaluate(async (include) => {
    const blob = await ve.backup.createBackup({ includeResults: include });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, includeResults);
  return JSON.parse(gunzipSync(Buffer.from(bytes)).toString("utf8")) as Record<string, unknown>;
};

const classState = (page: Page) =>
  page.evaluate(async () => ({
    scans: await ve.teacher.loadOmrScans<Record<string, unknown>>(),
    roster: await ve.teacher.loadOmrRoster(),
    examId: await ve.teacher.loadOmrExamId(),
    epoch: await ve.teacher.loadOmrClearEpoch(),
  }));

describe.skipIf(!HAS_CHROMIUM)("khôi phục class_data (Chromium thật) [bỏ qua nếu thiếu Chromium]", () => {
  let browser: Awaited<ReturnType<typeof startBrowser>>;
  beforeAll(async () => {
    browser = await startBrowser();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  });

  const source = async () => {
    const page = await browser.openPage();
    await restore(page, { ...emptyBackup(), exams: [exam()] });
    await page.evaluate(
      async (scans) => {
        await ve.teacher.saveOmrScans(scans);
        await ve.teacher.saveOmrRoster("000111\n000222");
        await ve.teacher.saveOmrExamId("E1");
      },
      [scan("a"), scan("b", { source: "phone", phoneKey: "phone:s:1:1", status: "needs_review", confirmed: null })],
    );
    return page;
  };

  it("đi trọn vòng sang máy trống ở cả hai chế độ; khôi phục hai lần không nhân đôi", async () => {
    const old = await source();
    const file = await exportFile(old, true);
    const before = await classState(old);
    for (const mode of ["merge", "replace"] as const) {
      const fresh = await browser.openPage();
      expect(await restore(fresh, file, mode)).toEqual({ clearEpochBefore: 0, clearEpochAfter: 1 });
      const after = await classState(fresh);
      expect(after).toEqual({ ...before, epoch: 1 });
      // Lần hai không ghi gì nên không tăng mốc.
      expect(await restore(fresh, file, mode)).toEqual({ clearEpochBefore: 1, clearEpochAfter: 1 });
      expect(await classState(fresh)).toEqual(after);
    }
  });

  it("không kèm kết quả hoặc chưa có dữ liệu lớp thì không có class_data; không lộ sổ phiên quét", async () => {
    const page = await source();
    expect(await exportFile(page, false)).not.toHaveProperty("class_data");
    expect(await exportFile(await browser.openPage(), true)).not.toHaveProperty("class_data");
    await page.evaluate(async () => {
      await ve.teacher.recordCreatedScanSession({
        ledgerEntry: {
          sessionId: "phien-gia",
          relayBase: "http://relay.test",
          teacherToken: "TOKEN-BI-MAT",
          createdAt: new Date().toISOString(),
        },
        activeSession: null,
        expectedClearEpoch: await ve.teacher.loadOmrClearEpoch(),
      });
    });
    const text = JSON.stringify(await exportFile(page, true));
    expect(text).not.toContain("TOKEN-BI-MAT");
    expect(text).not.toContain("__omr");
  });

  it("tệp cũ không có class_data: phiếu, danh sách và mốc trên máy giữ nguyên", async () => {
    const page = await source();
    const before = await classState(page);
    await restore(page, emptyBackup(), "replace");
    expect(await classState(page)).toEqual(before);
  });

  it("phiếu trùng id hoặc phoneKey và danh sách trên máy được giữ", async () => {
    const page = await source();
    await restore(
      page,
      withClass({
        scans: [scan("a", { fileName: "khac.png" }), scan("moi-id", { phoneKey: "phone:s:1:1" }), scan("c")],
        roster: "999",
        exam_id: "khong-co",
      }),
    );
    const state = await classState(page);
    expect(state.scans.map((s) => s.fileName)).toEqual(["a.png", "b.png", "c.png"]);
    expect(state.roster).toBe("000111\n000222");
    expect(state.examId).toBe("E1");
  });

  it("đề đang chọn không còn thì không đặt", async () => {
    const page = await browser.openPage();
    await restore(page, withClass({ roster: "1", exam_id: "khong-co" }));
    expect(await classState(page)).toMatchObject({ roster: "1", examId: "" });
  });

  it("đề trên máy khác đáp án thì phiếu phải xác nhận lại; giống thì giữ nguyên", async () => {
    const changed = await browser.openPage();
    await restore(changed, { ...emptyBackup(), exams: [exam("B")] });
    await restore(changed, withClass({ scans: [scan("a")] }));
    const [sheet] = (await classState(changed)).scans;
    expect(sheet).toMatchObject({ status: "needs_review", needsManualReconfirm: true, manualConfirmed: false });
    expect(sheet!.examId).toBeUndefined();
    expect(sheet!.confirmed).toEqual(scan("a").confirmed);

    const same = await browser.openPage();
    await restore(same, { ...emptyBackup(), exams: [exam()] });
    await restore(same, withClass({ scans: [scan("a")] }));
    expect((await classState(same)).scans).toEqual([scan("a")]);
  });

  it("thẻ giữ mốc cũ bị từ chối ghi, phiếu vừa khôi phục vẫn còn", async () => {
    const page = await browser.openPage();
    await restore(page, withClass({ scans: [scan("a")], roster: "1" }));
    const message = await page.evaluate(async () => {
      try {
        await ve.teacher.saveOmrScans([], "default", 0);
        await ve.teacher.saveOmrRoster("", "default", 0);
        return "không lỗi";
      } catch (error) {
        return (error as Error).name;
      }
    });
    expect(message).toBe("OmrClassDataClearedError");
    expect((await classState(page)).scans).toHaveLength(1);
  });

  it("một bước ghi lỗi giữa chừng thì không ghi gì", async () => {
    const page = await source();
    const before = await classState(page);
    const bytes = [...gzipSync(JSON.stringify({ ...withClass({ scans: [scan("c")] }), banks: [...emptyBackup().banks, { ...emptyBackup().banks[0], id: "moi" }] }))];
    const result = await page.evaluate(async (data) => {
      const { backup } = await ve.backup.readBackup(new Blob([new Uint8Array(data)]));
      // Giá trị không sao chép được vào IndexedDB làm put ném lỗi giữa giao dịch.
      (backup.class_data![0]!.scans![0] as { errorMessage: unknown }).errorMessage = () => {};
      const outcome = await ve.backup.restoreBackup(backup, "merge").then(
        () => "không lỗi",
        () => "lỗi",
      );
      return { outcome, banks: (await ve.teacher.listBanks()).map((b) => b.id) };
    }, bytes);
    expect(result).toEqual({ outcome: "lỗi", banks: ["default"] });
    expect(await classState(page)).toEqual(before);
  });

  it("500 phiếu giả: đo dung lượng và thời gian", async () => {
    const page = await browser.openPage();
    const measured = await page.evaluate(async (template) => {
      // Ảnh nhiễu 520×735, chất lượng 0.72: khó nén hơn ảnh chụp phiếu thật.
      const canvas = document.createElement("canvas");
      canvas.width = 520;
      canvas.height = 735;
      const context = canvas.getContext("2d")!;
      const image = context.createImageData(520, 735);
      for (let i = 0; i < image.data.length; i += 4) {
        const shade = 200 + Math.floor(Math.random() * 56);
        image.data.set([shade, shade, shade, 255], i);
      }
      context.putImageData(image, 0, 0);
      const thumbnailUrl = canvas.toDataURL("image/jpeg", 0.72);
      await ve.teacher.saveOmrScans(Array.from({ length: 500 }, (_, i) => ({ ...template, id: `s${i}`, thumbnailUrl })));
      let start = performance.now();
      const blob = await ve.backup.createBackup({ includeResults: true });
      const exportMs = performance.now() - start;
      start = performance.now();
      const { backup } = await ve.backup.readBackup(blob);
      await ve.backup.restoreBackup(backup, "merge");
      return {
        thumbKB: Math.round(thumbnailUrl.length / 1024),
        rawMB: +(JSON.stringify(backup).length / 1048576).toFixed(1),
        fileMB: +(blob.size / 1048576).toFixed(1),
        exportMs: Math.round(exportMs),
        restoreMs: Math.round(performance.now() - start),
      };
    }, scan("mau"));
    console.log("500 phiếu giả:", JSON.stringify(measured));
    expect(measured.rawMB).toBeLessThan(200);
  }, 120_000);
});
