import { describe, expect, it } from "vitest";
import { readSheet } from "./read";
import { filledSheet, photograph, type Shot } from "./synth.testutil";

describe("ảnh khó nhưng vẫn phải đọc được", () => {
  const cases: [string, Shot][] = [
    ["nghiêng 35°", { pitch: 35 }],
    ["nghiêng hai chiều", { pitch: 35, yaw: 20 }],
    ["rất tối, nhiều hạt", { brightness: 0.25, noise: 8 }],
  ];
  it.each(cases)("%s", (_, shot) => {
    const marks = filledSheet("robust");
    const result = readSheet(photograph(marks, shot));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sheet.blocked).toBe(false);
    let auto = 0;
    for (const answer of result.sheet.answers) {
      if (answer.uncertain) continue; // hỏi lại giáo viên là được phép, đoán sai thì không
      expect(answer.selected).toBe(Object.keys(marks.answers[answer.position]!)[0]);
      auto++;
    }
    expect(auto).toBeGreaterThanOrEqual(48);
  });
});
