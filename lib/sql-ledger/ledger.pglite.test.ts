// @vitest-environment node

import { describe, expect, test } from "vitest";
import {
  runSqlLedgerEvalCases,
  SQL_LEDGER_CASE_IDS,
} from "@/lib/autonomy/eval/benchmark/sql-ledger";

describe("SQL ledger against a Supabase-shaped database", () => {
  test("every case passes", async () => {
    const cases = await runSqlLedgerEvalCases();
    expect(cases.map((entry) => entry.caseId)).toEqual([
      ...SQL_LEDGER_CASE_IDS,
    ]);
    expect(cases.filter((entry) => !entry.sqlLedgerOk)).toEqual([]);
  }, 120_000);
});
