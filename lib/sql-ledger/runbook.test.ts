// @vitest-environment node

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readSelfRecord } from "./checksum";
import { SELF_RECORD_FROM, SQL_APPLY_ORDER } from "./order";

const runbook = readFileSync("docs/RUNBOOK-PRODUCTION-SQL.md", "utf8");
const rows = [
  ...runbook.matchAll(
    /^\| (\d+)\s+\| `([^`]+\.sql)`\s+\| `(sha256:[0-9a-f]+)`/gm
  ),
].map(([, position, file, checksum]) => ({
  position: Number(position),
  file,
  checksum,
}));

describe("production SQL runbook", () => {
  test("lists every self-recording file in apply order", () => {
    const start = SQL_APPLY_ORDER.indexOf(SELF_RECORD_FROM);
    expect(rows.map((row) => row.file)).toEqual(SQL_APPLY_ORDER.slice(start));
    expect(rows.map((row) => row.position)).toEqual(
      rows.map((_, index) => start + index + 1)
    );
  });

  test("checksums match each file's self-record line", () => {
    for (const row of rows) {
      const sql = readFileSync(`supabase/${row.file}`, "utf8");
      expect(readSelfRecord(sql)?.checksum, row.file).toBe(row.checksum);
    }
  });
});
