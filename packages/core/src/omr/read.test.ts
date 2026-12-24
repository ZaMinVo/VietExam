import { describe, expect, it } from "vitest";
import { readSheet } from "./read";
import { sheetLayout } from "./layout";
import { circle, disk, filledSheet, photograph, stroke, type SheetMarks, type Shot } from "./synth.testutil";
import type { AnswerLabel, ImageLike, ScannedSheet } from "./types";

declare const performance: { now(): number };
declare const console: { info(message: string): void };

function read(marks: SheetMarks, shot?: Shot): ScannedSheet {
  const result = readSheet(photograph(marks, shot));
  if (!result.ok) throw new Error(result.error.message);
  return result.sheet;
}

const marked = (marks: SheetMarks, q: number) => Object.keys(marks.answers[q] ?? {}) as AnswerLabel[];

// Each case draws and reads one or more photos in plain JS: well under 1 s alone, but several
// times that when the machine is busy, past vitest's 5 s default.
const PHOTO_TESTS = { timeout: 30_000 };

/** Every clear cell must be read, and read without asking the teacher. */
function expectExact(sheet: ScannedSheet, marks: SheetMarks) {
  expect(sheet.questionCount).toBe(marks.questionCount);
  expect(sheet.studentCode).toMatchObject({ value: marks.studentCode, uncertain: false });
  expect(sheet.variantCode).toMatchObject({ value: marks.variantCode, uncertain: false });
  expect(sheet.blocked).toBe(false);
  expect(sheet.answers.map((a) => [a.position, a.selected, a.uncertain])).toEqual(
    Array.from({ length: marks.questionCount }, (_, i) => [i + 1, marked(marks, i + 1)[0] ?? null, false]),
  );
}

/** Nothing wrong may pass as certain. */
function expectNoSilentError(sheet: ScannedSheet, marks: SheetMarks) {
  if (!sheet.studentCode.uncertain) expect(sheet.studentCode.value).toBe(marks.studentCode);
  if (!sheet.variantCode.uncertain) expect(sheet.variantCode.value).toBe(marks.variantCode);
  const silent = sheet.answers.filter((a) => {
    const truth = marked(marks, a.position);
    return !a.uncertain && a.selected !== (truth.length === 1 ? truth[0] : truth.length === 0 ? null : "multiple");
  });
  expect(silent).toEqual([]);
}

describe("readSheet on clear sheets", PHOTO_TESTS, () => {
  it("reads a straight photo, leading zeros and blank answers included", () => {
    const marks = filledSheet("straight");
    marks.studentCode = "001209";
    delete marks.answers[7];
    delete marks.answers[50];
    expectExact(read(marks), marks);
  });

  it.each([1, 25, 26, 40])("reads a %i-question sheet", (n) => {
    const marks = filledSheet(`count-${n}`, n);
    expectExact(read(marks), marks);
  });

  it.each([17, 90, 135, 180, 270, -60])("reads a sheet rotated %i°", (rotate) => {
    const marks = filledSheet(`rot-${rotate}`);
    expectExact(read(marks, { rotate, width: 1600, height: 1600 }), marks);
  });

  it.each<[string, Shot]>([
    ["tilted back 20°", { pitch: 20 }],
    ["tilted forward 20°", { pitch: -20 }],
    ["turned 20°", { yaw: 20 }],
    ["tilted both ways and rotated", { pitch: 15, yaw: -15, rotate: 200 }],
    ["dark", { brightness: 0.3 }],
    ["unevenly lit", { shade: 0.45 }],
    ["blurred", { blur: 1.5 }],
    ["noisy", { noise: 10 }],
    ["dim, shaded, blurred, noisy and tilted", { brightness: 0.55, shade: 0.7, blur: 1, noise: 7, pitch: 12, yaw: 10, rotate: 8 }],
    ["small in the frame", { fill: 0.65 }],
    ["landscape webcam frame", { width: 1920, height: 1080, rotate: 90, fill: 0.95 }],
  ])("reads a sheet that is %s", (name, shot) => {
    const marks = filledSheet(name);
    expectExact(read(marks, shot), marks);
  });

  it("reports the marker centres in image pixels, top-left first", () => {
    const upright = read(filledSheet("corners")).corners;
    expect(upright[0]!.x).toBeLessThan(upright[1]!.x);
    expect(upright[0]!.y).toBeLessThan(upright[3]!.y);
    const upsideDown = read(filledSheet("corners"), { rotate: 180 }).corners;
    expect(upsideDown[0]!.x).toBeGreaterThan(upsideDown[1]!.x);
    expect(upsideDown[0]!.y).toBeGreaterThan(upsideDown[3]!.y);
  });
});

describe("readSheet on doubtful marks", PHOTO_TESTS, () => {
  it("flags two full marks as multiple with no guess", () => {
    const marks = filledSheet("multiple");
    marks.answers[3] = { A: { gray: 40 }, C: { gray: 45 } };
    const answer = read(marks).answers[2]!;
    expect(answer).toMatchObject({ selected: null, uncertain: true, reason: "multiple" });
  });

  it("flags an erased mark left beside the new one", () => {
    const marks = filledSheet("erased");
    marks.answers[5] = { B: { gray: 40 }, D: { gray: 185 } };
    expect(read(marks).answers[4]).toMatchObject({ selected: "B", uncertain: true, reason: "erased" });
  });

  it.each<[string, { gray: number; shape?: "cross" | "disk" }]>([
    ["a light pencil fill", { gray: 160 }],
    ["a cross", { gray: 40, shape: "cross" }],
    ["a trace of eraser", { gray: 190 }],
  ])("flags %s instead of guessing silently", (name, mark) => {
    const marks = filledSheet(name);
    marks.answers[9] = { C: mark };
    expect(read(marks).answers[8]).toMatchObject({ selected: "C", uncertain: true, reason: "faint" });
  });

  it("never passes a wrong answer silently, however light the pencil", () => {
    const marks = filledSheet("ladder");
    for (let q = 1; q <= 50; q++) marks.answers[q] = { B: { gray: 40 + Math.round((q - 1) * 3.2) } };
    for (const shot of [{}, { brightness: 0.4, noise: 6 }, { blur: 1.2, pitch: 18 }]) {
      const sheet = read(marks, shot);
      // A mark darker than about 15 % is either read or put in front of the teacher.
      for (const a of sheet.answers.slice(0, 47)) expect(a.selected === "B" || a.uncertain).toBe(true);
      for (const a of sheet.answers) if (!a.uncertain) expect([null, "B"]).toContain(a.selected);
      expect(sheet.answers[0]).toMatchObject({ selected: "B", uncertain: false });
    }
  });

  it("blocks the sheet when an SBD column is empty", () => {
    const marks = filledSheet("missing-digit");
    marks.studentCode = "12 456";
    const sheet = read(marks);
    expect(sheet.studentCode).toMatchObject({ value: null, uncertain: true });
    expect(sheet.studentCode.digits[2]).toMatchObject({ digit: null, reason: "missing" });
    expect(sheet.blocked).toBe(true);
  });

  it("blocks the sheet when mã đề has two marks in a column", () => {
    const marks = filledSheet("double-code");
    marks.variantCode = "102";
    marks.extraVariant = [[2, 3, { gray: 40 }]];
    const sheet = read(marks);
    expect(sheet.variantCode.uncertain).toBe(true);
    expect(sheet.variantCode.digits[2]).toMatchObject({ uncertain: true, reason: "multiple" });
    expect(sheet.blocked).toBe(true);
  });

  it.each([2, 4, -4, 5])("reads paper bent %i mm exactly", (curl) => {
    const marks = filledSheet(`curl-${curl}`);
    expectExact(read(marks, { curl, pitch: 8, rotate: 3 }), marks);
  });

  it.each([7, 9, 12, -9])("never passes a wrong answer silently on paper bent %i mm", (curl) => {
    const marks = filledSheet(`curl-${curl}`);
    for (const shot of [{ curl }, { curl, pitch: 18, fill: 0.65, blur: 1, noise: 8 }]) {
      const result = readSheet(photograph(marks, shot));
      if (result.ok) expectNoSilentError(result.sheet, marks);
    }
  });

  it("asks to flatten the sheet when a check mark is hidden", () => {
    const image = photograph(filledSheet("hidden-mark"), { cover: [{ x: 90, y: 142, width: 12, height: 12, gray: 235 }] });
    expect(readSheet(image)).toMatchObject({ ok: false, error: { code: "SHEET_NOT_FLAT" } });
  });

  /** A dark square on a light desk, beside the sheet and a little bigger than a corner marker. */
  const onTheDesk = (image: ImageLike, x: number, y: number, side = 46): ImageLike => {
    // The stand-in desk is grey 70; a light one keeps the patch a shape of its own.
    for (let i = 0; i < image.data.length; i += 4) if (image.data[i] === 70) image.data.fill(170, i, i + 3);
    for (let dy = 0; dy < side; dy++) {
      for (let dx = 0; dx < side; dx++) image.data.set([5, 5, 5, 255], ((y + dy) * image.width + x + dx) * 4);
    }
    return image;
  };
  const DESK = { width: 1600, height: 1600 };

  it("is not fooled into a bent sheet by a dark patch on the desk", () => {
    const marks = filledSheet("desk-patch");
    const sheet = readSheet(onTheDesk(photograph(marks, DESK), 1327, 1432));
    if (!sheet.ok) throw new Error(sheet.error.code);
    expectExact(sheet.sheet, marks);
  });

  it("still asks to flatten a hidden check mark when there is a patch on the desk", () => {
    const shot = { ...DESK, cover: [{ x: 90, y: 142, width: 12, height: 12, gray: 235 }] };
    const image = onTheDesk(photograph(filledSheet("desk-hidden"), shot), 1327, 1432);
    expect(readSheet(image)).toMatchObject({ ok: false, error: { code: "SHEET_NOT_FLAT" } });
  });

  it("does not report a covered bubble as a certain blank", () => {
    const marks = filledSheet("covered");
    // A strip of paper lying over questions 1–3.
    const sheet = read(marks, { cover: [{ x: 42, y: 127, width: 32, height: 17, gray: PAPER_GRAY }] });
    expectNoSilentError(sheet, marks);
    expect(sheet.answers[0]).toMatchObject({ uncertain: true, reason: "unaligned" });
  });
});

const PAPER_GRAY = 235;

describe("readSheet never passes these silently", PHOTO_TESTS, () => {
  const layout = sheetLayout(50);
  const r = layout.bubbleRadius;
  const bubbleB = layout.answers[8]!.bubbles[1]!;
  const shots: [string, Shot][] = [
    ["flat", {}],
    ["tilted and noisy", { pitch: 14, rotate: 6, noise: 5, blur: 0.8 }],
    ["large photo", { width: 3024, height: 4032 }],
  ];
  const nineBlank = () => {
    const marks = filledSheet("stray");
    delete marks.answers[9];
    return marks;
  };
  const expectNineFlagged = (edit: Shot["edit"]) => {
    for (const [name, shot] of shots) {
      const sheet = read(nineBlank(), { ...shot, edit });
      expect(sheet.answers[8]!.uncertain, name).toBe(true);
      expectNoSilentError(sheet, nineBlank());
    }
  };

  // Up to about 2.7 mm a solid disk is the same picture as a neatly filled bubble (radius 2.4 mm).
  it.each([2.9, 3.2, 3.6])("a dark round stain of radius %f mm over an empty bubble", (radius) => {
    expectNineFlagged(disk(bubbleB, radius, 40));
  });

  it("still reads a fill that runs a little over the outline", () => {
    const marks = filledSheet("overfill");
    delete marks.answers[9];
    const truth = { ...marks, answers: { ...marks.answers, 9: { B: { gray: 40 } } } };
    for (const [name, shot] of shots) {
      expect(read(marks, { ...shot, edit: disk(bubbleB, 2.6, 40) }).answers[8], name).toMatchObject({
        selected: "B",
        uncertain: false,
      });
    }
    expectExact(read(truth), truth);
  });

  it("the same stain in an empty SBD column blocks the sheet", () => {
    for (const [name, shot] of shots) {
      const marks = filledSheet("stain-code");
      marks.studentCode = "12 456";
      const sheet = read(marks, { ...shot, edit: disk(layout.studentCode[2]![4]!, 3, 40) });
      expect(sheet.studentCode.digits[2]!.uncertain, name).toBe(true);
      expect(sheet.blocked, name).toBe(true);
    }
  });

  it.each<[string, NonNullable<Shot["edit"]>]>([
    ["a 0.2 mm light stroke", stroke(bubbleB, { x: -1.4, y: 1.4 }, { x: 1.4, y: -1.4 }, 0.2, 140)],
    ["a 0.35 mm light stroke", stroke(bubbleB, { x: -1.4, y: 1.4 }, { x: 1.4, y: -1.4 }, 0.35, 140)],
    ["a 0.2 mm dark stroke", stroke(bubbleB, { x: -1.4, y: 1.4 }, { x: 1.4, y: -1.4 }, 0.2, 40)],
    ["a circle drawn around the bubble", circle(bubbleB, r + 0.8, 0.35, 90)],
    ["a wider circle around the bubble", circle(bubbleB, r + 1, 0.5, 40)],
    ["a thin wide circle around the bubble", circle(bubbleB, r + 1, 0.2, 90)],
    ["a line under the bubble", stroke(bubbleB, { x: -1.5, y: r + 0.5 }, { x: 1.5, y: r + 0.5 }, 0.35, 90)],
  ])("%s", (_, edit) => {
    expectNineFlagged(edit);
  });

  it.each([235, 255])("glare (grey %i) washing out the inside of a filled bubble", (gray) => {
    const marks = filledSheet("glare");
    for (const q of [3, 9, 30]) {
      const chosen = layout.answers[q - 1]!.bubbles.find((b) => marks.answers[q]![b.label])!;
      for (const [name, shot] of shots) {
        const sheet = read(marks, { ...shot, edit: disk(chosen, r - 0.3, gray) });
        expect(sheet.answers[q - 1]!.uncertain, `${name}, question ${q}`).toBe(true);
        expectNoSilentError(sheet, marks);
      }
    }
    // Nine photos, three of them 3024x4032: about 9 s on CI, 19 s under load here; CI runners have
    // run CPU-bound tests 7x slower than usual.
  }, 60_000);

  it.each([
    ["of the same size", 0.9, 0.9],
    ["with the right one smaller", 0.92, 0.8],
    ["with the right one much smaller", 0.95, 0.6],
  ])("two sheets in one photo %s", (_, left, right) => {
    const width = 1200;
    const height = 1600;
    const images = [
      photograph(filledSheet("first"), { width, height, fill: left }),
      photograph(filledSheet("second"), { width, height, fill: right }),
    ];
    const data = new Uint8ClampedArray(width * 2 * height * 4);
    images.forEach((image: ImageLike, side) => {
      for (let y = 0; y < height; y++) {
        data.set(image.data.subarray(y * width * 4, (y + 1) * width * 4), (y * width * 2 + side * width) * 4);
      }
    });
    expect(readSheet({ width: width * 2, height, data })).toMatchObject({
      ok: false,
      error: { code: "MULTIPLE_SHEETS" },
    });
  });
});

describe("readSheet on random sheets", () => {
  it("reads every clear cell and flags every doubtful one across 30 random photos", () => {
    for (let n = 0; n < 30; n++) {
      const marks = filledSheet(`random-${n}`);
      const doubtful = [1 + (n % 50), 1 + ((n * 7 + 11) % 50)];
      marks.answers[doubtful[0]!] = { A: { gray: 40 }, B: { gray: 40 } };
      marks.answers[doubtful[1]!] = { D: { gray: 40 }, A: { gray: 180 } };
      const sheet = read(marks, {
        rotate: (n * 47) % 360,
        pitch: ((n * 13) % 41) - 20,
        yaw: ((n * 29) % 31) - 15,
        brightness: 0.45 + (n % 6) * 0.1,
        shade: 0.6 + (n % 5) * 0.1,
        blur: (n % 4) * 0.4,
        noise: n % 8,
        width: 1600,
        height: 1600,
        seed: `noise-${n}`,
      });
      expectNoSilentError(sheet, marks);
      expect(sheet.blocked, `sheet ${n}`).toBe(false);
      const flagged = sheet.answers.filter((a) => a.uncertain).map((a) => a.position);
      expect(flagged, `sheet ${n}`).toEqual([...doubtful].sort((a, b) => a - b));
    }
  }, 120_000);
});

// The corner case draws a photo and tries every candidate frame: about 1.2 s alone, 10-15 s measured
// on a machine with four busy processes per core.
describe("readSheet errors", PHOTO_TESTS, () => {
  const notFound = { ok: false, error: { code: "MARKERS_NOT_FOUND", message: expect.stringContaining("4 ô vuông đen") } };

  it("asks for all four corners when one is out of sight", () => {
    const image = photograph(filledSheet("corner"), { cover: [{ x: 185, y: 272, width: 25, height: 25, gray: 235 }] });
    expect(readSheet(image)).toMatchObject(notFound);
  });

  it.each([0, 128, 255])("finds nothing in a flat image of grey %i", (gray) => {
    const data = new Uint8ClampedArray(640 * 480 * 4).fill(gray);
    expect(readSheet({ width: 640, height: 480, data })).toMatchObject(notFound);
  });

  it.each([
    ["short data", { width: 640, height: 480, data: new Uint8ClampedArray(10) }],
    ["a tiny image", { width: 100, height: 100, data: new Uint8ClampedArray(40_000) }],
    ["a huge size", { width: 100_000, height: 100_000, data: new Uint8ClampedArray(4) }],
    ["a fractional size", { width: 640.5, height: 480, data: new Uint8ClampedArray(4) }],
  ])("rejects %s", (_, image) => {
    expect(readSheet(image)).toMatchObject({ ok: false, error: { code: "BAD_IMAGE" } });
  });
});

describe("readSheet speed", () => {
  it.each([[1200, 1600], [3024, 4032]])("reads a %i×%i photo within 1.5 s", (width, height) => {
    const image = photograph(filledSheet("speed"), { width, height, pitch: 10, rotate: 5 });
    const start = performance.now();
    expect(readSheet(image).ok).toBe(true);
    const ms = performance.now() - start;
    console.info(`readSheet ${width}x${height}: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1500);
  }, 60_000);
});
