import { describe, expect, it } from "vitest";
import { MAX_CSV_BYTES, MAX_DOCX_BYTES, importCsv, importDocx, readImportBytes } from "../src/teacher/coreAdapter";

describe("readImportBytes", () => {
  it("never reads more than one byte past the CSV limit, and the importer still rejects the file", async () => {
    const file = new Blob([new Uint8Array(MAX_CSV_BYTES + 1024 * 1024)]);
    const bytes = await readImportBytes(file, false);
    expect(bytes.byteLength).toBe(MAX_CSV_BYTES + 1);
    expect(importCsv(bytes, "big.csv").warnings[0]?.code).toBe("FILE_TOO_LARGE");
  });

  it("never reads more than one byte past the DOCX limit, and the importer still rejects the file", async () => {
    const file = new Blob([new Uint8Array(MAX_DOCX_BYTES + 1024 * 1024)]);
    const bytes = await readImportBytes(file, true);
    expect(bytes.byteLength).toBe(MAX_DOCX_BYTES + 1);
    const result = importDocx(bytes, "big.docx");
    expect(result.questions).toEqual([]);
    expect(result.warnings[0]?.code).toBe("FILE_TOO_LARGE");
    expect(result.warnings[0]?.severity).toBe("error");
  });

  it("reads a small file whole", async () => {
    expect(await readImportBytes(new Blob(["abc"]), false)).toHaveLength(3);
  });
});
