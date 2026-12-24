import { describe, expect, it } from "vitest";
import { importCsv } from "@vietexam/core/import/csv";
import { mergeImported } from "../src/teacher/mergeImport";

const load = (text: string) => importCsv(new TextEncoder().encode(text), "a.csv").questions;

describe("mergeImported", () => {
  const stored = load("question,A,B,answer,chapter,level\nq1,x,y,A,C1,NB").map((q) => ({ ...q, keep_option_order: true }));

  it("câu trùng giữ cờ người dùng đã bật và chương/mức độ tệp mới không có", () => {
    const { merged, saved, addedCount } = mergeImported(stored, load("question,A,B,answer\nq1,x,y,B\nq2,x,y,A"));
    expect(addedCount).toBe(1);
    expect(saved).toHaveLength(2);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ keep_option_order: true, chapter: "C1", level: "nhan_biet", correct: ["B"] });
    expect(saved[0]).toEqual(merged[0]);
  });

  it("tệp mới có chương/mức độ thì cập nhật; cờ người dùng tắt không bị tệp bật lại", () => {
    const off = stored.map((q) => ({ ...q, keep_option_order: false }));
    const { merged } = mergeImported(off, load("question,A,B,answer,keep_order,chapter,level\nq1,x,y,A,x,C2,VD"));
    expect(merged[0]).toMatchObject({ keep_option_order: false, chapter: "C2", level: "van_dung" });
  });
});
