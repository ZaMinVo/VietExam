// Safe CSV writing (plan 1.6). Cell text is untrusted and may be opened in a spreadsheet.

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };

/** A spreadsheet would run these as a formula (OWASP "CSV injection"). */
const FORMULA_START = /^[=+\-@\t\r\n]/;

/** Always quoted, so delimiters and line breaks stay inside the cell. */
export function escapeCsvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => `${row.map(escapeCsvCell).join(",")}\r\n`).join("");
}

/** UTF-8 with BOM, so that Excel shows Vietnamese correctly. */
export function encodeCsv(rows: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(`\uFEFF${toCsv(rows)}`);
}
