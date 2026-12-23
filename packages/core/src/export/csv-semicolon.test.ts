import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { toCsv } from "./csv";

/**
 * Excel on a locale whose list separator is ";" (vi-VN) splits our "," file at ";" and line breaks.
 * A quote only opens a quoted field at the start of a field; text after the closing quote is literal.
 */
function openWithSemicolon(csv: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  let atStart = true;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (atStart && c === '"') {
      quoted = true;
      atStart = false;
    } else if (c === ";" || c === "\r" || c === "\n") {
      cells.push(cell);
      cell = "";
      atStart = true;
    } else {
      cell += c;
      atStart = false;
    }
  }
  cells.push(cell);
  return cells;
}

const formulas = (csv: string) => openWithSemicolon(csv).filter((c) => /^[ ]*[=+\-@]/.test(c) && !/^[+-]\d+([.,]\d+)?$/.test(c) && !/^[ ]*[+-]\s*\d+([.,]\d+)?\s*[)\]}]/.test(c));

describe("CSV export opened with ';' as the separator", () => {
  it.each([
    "x;=1+1",
    "x;=cmd|' /C calc'!A0;y",
    "x; +1+1",
    "x;@SUM(A1)",
    'x;"=1+1',
    "x\n=1+1",
    "x\r\n\"-2+3",
    "x;\t=1+1",
    "x;-2+3",
    "x\t=1+1",
  ])("never yields a formula cell for %j", (value) => {
    expect(formulas(toCsv([["101", value, "z"]]))).toEqual([]);
  });

  it.each(["x;", "x\n", 'x;"', 'x;""'])("stays safe when a cell ends with %j and the next one is hostile", (end) => {
    expect(formulas(toCsv([[end, "=1+1", end], [";=2", end]]))).toEqual([]);
  });

  it.each(["A(1; -2)", "S = {0; -1,5; 3}", "a; b - c"])("leaves ordinary maths text unchanged: %j", (value) => {
    expect(Papa.parse(toCsv([[value]]).trimEnd(), { delimiter: "," }).data).toEqual([[value]]);
  });
});
