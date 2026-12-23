// Safe CSV writing (plan 1.6). Cell text is untrusted and may be opened in a spreadsheet.

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };

/** A spreadsheet would run these as a formula (OWASP "CSV injection"). */
const FORMULA_START = /^[=+\-@\t\r\n]/;

/**
 * Excel with ";" as list separator splits this "," file inside a cell, at ";" and line breaks,
 * so what follows one must not look like a formula either. A lone signed number before ")", "]",
 * "}" or ";" is left alone, to keep maths such as "A(1; -2)" unchanged.
 */
const INNER_FORMULA = /([;\t\r\n])(?=[ "]*[=+\-@])(?![ ]*[+-]\s*\d+(?:[.,]\d+)?\s*[)\]};])/g;

/** Always quoted, so delimiters and line breaks stay inside the cell for a "," reader. */
export function escapeCsvCell(value: string): string {
  const inner = value.replace(INNER_FORMULA, "$1'");
  const safe = FORMULA_START.test(value) ? `'${inner}` : inner;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => `${row.map(escapeCsvCell).join(",")}\r\n`).join("");
}

/** UTF-8 with BOM, so that Excel shows Vietnamese correctly. */
export function encodeCsv(rows: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(`\uFEFF${toCsv(rows)}`);
}
