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

  it("tệp ghi keep_order thì bật cờ; chương/mức độ trong tệp mới được cập nhật", () => {
    const off = stored.map((q) => ({ ...q, keep_option_order: false }));
    const { merged } = mergeImported(off, load("question,A,B,answer,keep_order,chapter,level\nq1,x,y,A,x,C2,VD"));
    expect(merged[0]).toMatchObject({ keep_option_order: true, chapter: "C2", level: "van_dung" });
  });

  it("tệp không có chủ đề thì giữ chủ đề cũ; tệp có thì cập nhật", () => {
    const withTopic = load("question,A,B,answer,topic\nq1,x,y,A,T1");
    expect(mergeImported(withTopic, load("question,A,B,answer\nq1,x,y,A")).merged[0]!.topic).toBe("T1");
    expect(mergeImported(withTopic, load("question,A,B,answer,topic\nq1,x,y,A,T2")).merged[0]!.topic).toBe("T2");
  });
});
