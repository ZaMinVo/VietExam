import { describe, expect, it } from "vitest";
import { MAX_CSV_BYTES, importCsv, readImportBytes } from "../src/teacher/coreAdapter";

describe("readImportBytes", () => {
  it("never reads more than one byte past the CSV limit, and the importer still rejects the file", async () => {
    const file = new Blob([new Uint8Array(MAX_CSV_BYTES + 1024 * 1024)]);
    const bytes = await readImportBytes(file, false);
    expect(bytes.byteLength).toBe(MAX_CSV_BYTES + 1);
    expect(importCsv(bytes, "big.csv").warnings[0]?.code).toBe("FILE_TOO_LARGE");
  });

  it("reads a small file whole", async () => {
    expect(await readImportBytes(new Blob(["abc"]), false)).toHaveLength(3);
  });
});
